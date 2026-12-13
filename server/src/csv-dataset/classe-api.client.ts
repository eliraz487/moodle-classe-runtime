import { BadRequestException, Injectable } from "@nestjs/common";

type RecordLike = Record<string, unknown>;

export type ClasseListPayload = {
  rawPayload: RecordLike;
  results: RecordLike[];
};

type ClasseAuthOptions = {
  classeUsername?: string;
  classePassword?: string;
};

@Injectable()
export class ClasseApiClient {
  private jwtCache: { token: string; expiresAt: number } | null = null;

  private readonly apiBaseUrl = (
    process.env.CLASSE_API_BASE_URL ?? "https://www.classe.world/api"
  ).replace(/\/+$/, "");

  private readonly authBaseUrl = (
    process.env.CLASSE_AUTH_BASE_URL ?? this.apiBaseUrl.replace(/\/api$/i, "")
  ).replace(/\/+$/, "");

  async getJwtToken(options: ClasseAuthOptions = {}): Promise<string> {
    const cached = this.jwtCache;
    if (cached && cached.expiresAt > Date.now()) {
      return cached.token;
    }

    const username = (options.classeUsername ?? process.env.CLASSE_USERNAME ?? "").trim();
    const password = (options.classePassword ?? process.env.CLASSE_PASSWORD ?? "").trim();

    if (!username || !password) {
      throw new BadRequestException("Classe credentials are missing");
    }

    const response = await fetch(`${this.authBaseUrl}/auth/dj-rest-auth/login/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });

    const body = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      token?: string;
      detail?: string;
    };

    if (!response.ok) {
      throw new BadRequestException(
        `Classe login failed (${response.status}): ${String(body.detail ?? "request failed")}`,
      );
    }

    const token = String(body.access_token ?? body.token ?? "").trim();
    if (!token) {
      throw new BadRequestException("Classe login did not return a token");
    }

    this.jwtCache = { token, expiresAt: Date.now() + 5 * 60 * 1000 };
    return token;
  }

  invalidateCache(): void {
    this.jwtCache = null;
  }

  async fetchObject(path: string, token?: string): Promise<RecordLike> {
    const body = await this.fetchUnknown(path, token);
    return this.asRecord(body);
  }

  async postObject(
    path: string,
    payload: Record<string, unknown>,
    token?: string,
  ): Promise<RecordLike> {
    const body = await this.postUnknown(path, payload, token);
    return this.asRecord(body);
  }

  async fetchListPayload(path: string, token?: string): Promise<ClasseListPayload> {
    const body = await this.fetchUnknown(path, token);

    if (Array.isArray(body)) {
      const results = body.filter(
        (item): item is RecordLike =>
          typeof item === "object" && item !== null && !Array.isArray(item),
      );
      return {
        rawPayload: { count: results.length, next: null, previous: null, results },
        results,
      };
    }

    const record = this.asRecord(body);
    const results = Array.isArray(record.results)
      ? record.results.filter(
          (item): item is RecordLike =>
            typeof item === "object" && item !== null && !Array.isArray(item),
        )
      : [];

    const rawPayload = {
      count: this.toNumber(record.count, results.length),
      next: this.nullableString(record.next),
      previous: this.nullableString(record.previous),
      results,
    };

    return { rawPayload, results };
  }

  async fetchUnknown(path: string, token?: string): Promise<unknown> {
    const resolvedToken = token ?? (await this.getJwtToken({}));
    const url = `${this.apiBaseUrl}${path.startsWith("/") ? path : `/${path}`}`;

    let response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `JWT ${resolvedToken}` },
    });

    if (response.status === 401 && !token) {
      this.invalidateCache();
      const refreshed = await this.getJwtToken({});
      response = await fetch(url, {
        method: "GET",
        headers: { Authorization: `JWT ${refreshed}` },
      });
    }

    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail =
        typeof body === "object" && body !== null && !Array.isArray(body)
          ? String((body as { detail?: unknown }).detail ?? "request failed")
          : "request failed";
      throw new BadRequestException(
        `Classe API request failed (${response.status}) for ${path}: ${detail}`,
      );
    }

    return body;
  }

  async postUnknown(
    path: string,
    payload: Record<string, unknown>,
    token?: string,
  ): Promise<unknown> {
    const resolvedToken = token ?? (await this.getJwtToken({}));
    const url = `${this.apiBaseUrl}${path.startsWith("/") ? path : `/${path}`}`;

    let response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `JWT ${resolvedToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (response.status === 401 && !token) {
      this.invalidateCache();
      const refreshed = await this.getJwtToken({});
      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `JWT ${refreshed}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
    }

    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail =
        typeof body === "object" && body !== null && !Array.isArray(body)
          ? String((body as { detail?: unknown }).detail ?? "request failed")
          : "request failed";
      throw new BadRequestException(
        `Classe API request failed (${response.status}) for ${path}: ${detail}`,
      );
    }

    return body;
  }

  private asRecord(value: unknown): RecordLike {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return value as RecordLike;
    }
    return {};
  }

  private toNumber(value: unknown, fallback: number): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  private nullableString(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const normalized = value.trim();
    return normalized || null;
  }
}
