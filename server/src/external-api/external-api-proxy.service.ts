import {
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";

type QueryValue = string | string[] | undefined;
type QueryMap = Record<string, QueryValue>;

function buildQueryString(query: QueryMap): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) {
      continue;
    }

    if (Array.isArray(value)) {
      value.forEach((item) => params.append(key, item));
      continue;
    }

    params.set(key, value);
  }

  return params.toString();
}

function parseJsonSafely(text: string): unknown {
  if (!text.trim()) {
    return null;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

@Injectable()
export class ExternalApiProxyService {
  private readonly logger = new Logger(ExternalApiProxyService.name);
  private readonly baseUrl = (
    process.env.CLASSE_API_BASE_URL ?? "https://www.classe.world/api"
  ).replace(/\/+$/, "");

  async forward(
    pathname: string,
    query: QueryMap,
    authorizationHeader?: string,
  ): Promise<unknown> {
    const authorization = (authorizationHeader ?? "").trim();

    if (!authorization.startsWith("Bearer ")) {
      throw new UnauthorizedException("Authorization Bearer token is required");
    }

    const queryString = buildQueryString(query);
    const url = `${this.baseUrl}${pathname}${queryString ? `?${queryString}` : ""}`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: {
          Authorization: authorization,
        },
      });
    } catch (error) {
      this.logger.error(`Proxy request failed for ${pathname}`, error);
      throw new InternalServerErrorException("Failed to reach external API");
    }

    const text = await response.text();
    const body = parseJsonSafely(text);

    if (!response.ok) {
      throw new HttpException(
        {
          error: "External API request failed",
          statusCode: response.status,
          details: body,
        },
        response.status,
      );
    }

    return body;
  }
}
