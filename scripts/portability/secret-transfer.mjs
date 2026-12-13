import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
} from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const FORMAT = "module-secret-transfer";
const VERSION = 1;
const SCRYPT = Object.freeze({ N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

function fail(message) {
  throw new Error(message);
}

function parseArgs(argv) {
  const [operation, ...tokens] = argv;
  const options = {};
  for (let index = 0; index < tokens.length; index += 2) {
    const key = tokens[index];
    const value = tokens[index + 1];
    if (!key?.startsWith("--") || value === undefined) {
      fail("Invalid secret-transfer arguments.");
    }
    options[key.slice(2)] = value;
  }
  if (!operation || !["export", "import"].includes(operation)) {
    fail("Operation must be export or import.");
  }
  return { operation, options };
}

function readPassphrase() {
  const input = readFileSync(0, "utf8").replace(/\r?\n$/, "");
  if (input.length < 20) {
    fail("Passphrase must contain at least 20 characters.");
  }
  return input;
}

function readJson(filePath, label) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    fail(`Unable to read ${label}.`);
  }
}

function getProjectName(repoRoot) {
  const packageJson = readJson(path.join(repoRoot, "server", "package.json"), "project package.json");
  return String(packageJson.name || "").replace(/-server$/, "");
}

function normalizeRelativePath(relativePath) {
  const normalized = String(relativePath || "").replaceAll("\\", "/");
  if (
    !normalized ||
    path.posix.isAbsolute(normalized) ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    normalized.includes("\0")
  ) {
    fail("Secret-transfer path is not repository-relative.");
  }
  return normalized;
}

function resolveRepoPath(repoRoot, relativePath) {
  const normalized = normalizeRelativePath(relativePath);
  const resolvedRoot = path.resolve(repoRoot);
  const resolved = path.resolve(resolvedRoot, ...normalized.split("/"));
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
    fail("Secret-transfer path escapes the repository.");
  }
  return { normalized, resolved };
}

function assertNoSymlinkPath(repoRoot, relativePath) {
  let current = path.resolve(repoRoot);
  for (const segment of normalizeRelativePath(relativePath).split("/")) {
    current = path.join(current, segment);
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) {
      fail("Secret-transfer paths may not traverse symbolic links.");
    }
  }
}

function isInside(parent, candidate) {
  const resolvedParent = path.resolve(parent);
  const resolvedCandidate = path.resolve(candidate);
  return resolvedCandidate === resolvedParent || resolvedCandidate.startsWith(`${resolvedParent}${path.sep}`);
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function deriveKey(passphrase, salt) {
  return scryptSync(passphrase, salt, 32, SCRYPT);
}

function buildEnvelope(payload, metadata, passphrase) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cryptoHeader = {
    algorithm: "aes-256-gcm",
    kdf: "scrypt",
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    scrypt: { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p },
  };
  const authenticatedHeader = { format: FORMAT, version: VERSION, crypto: cryptoHeader, metadata };
  const aad = Buffer.from(JSON.stringify(authenticatedHeader), "utf8");
  const cipher = createCipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
  cipher.setAAD(aad);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    ...authenticatedHeader,
    crypto: { ...cryptoHeader, tag: cipher.getAuthTag().toString("base64") },
    ciphertext: ciphertext.toString("base64"),
  };
}

function openEnvelope(envelope, passphrase) {
  if (envelope?.format !== FORMAT || envelope?.version !== VERSION) {
    fail("Unsupported encrypted transfer bundle.");
  }
  const { tag, ...cryptoHeader } = envelope.crypto || {};
  if (
    cryptoHeader.algorithm !== "aes-256-gcm" ||
    cryptoHeader.kdf !== "scrypt" ||
    !cryptoHeader.salt ||
    !cryptoHeader.iv ||
    !tag ||
    !envelope.ciphertext
  ) {
    fail("Encrypted transfer bundle is incomplete.");
  }
  const authenticatedHeader = {
    format: envelope.format,
    version: envelope.version,
    crypto: cryptoHeader,
    metadata: envelope.metadata,
  };
  try {
    const salt = Buffer.from(cryptoHeader.salt, "base64");
    const iv = Buffer.from(cryptoHeader.iv, "base64");
    const decipher = createDecipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
    decipher.setAAD(Buffer.from(JSON.stringify(authenticatedHeader), "utf8"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, "base64")),
      decipher.final(),
    ]);
    return JSON.parse(plaintext.toString("utf8"));
  } catch {
    fail("Bundle authentication failed. Check the passphrase and file integrity.");
  }
}

function setUserOnlyPermissions(filePath) {
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Windows ACLs are applied below.
  }
  if (process.platform !== "win32") return;
  const identity = spawnSync("whoami", [], { encoding: "utf8", windowsHide: true });
  const username = identity.stdout?.trim();
  if (identity.status !== 0 || !username) fail("Unable to determine the current Windows identity.");
  const acl = spawnSync(
    "icacls",
    [filePath, "/inheritance:r", "/grant:r", `${username}:(F)`, "/c", "/q"],
    { encoding: "utf8", windowsHide: true },
  );
  if (acl.status !== 0) fail("Unable to apply user-only permissions to a secret file.");
}

function atomicWrite(filePath, content, { overwrite = false, protect = true } = {}) {
  const parent = path.dirname(filePath);
  mkdirSync(parent, { recursive: true });
  if (!overwrite && existsSync(filePath)) fail("Destination already exists; choose a new bundle path.");
  const temporary = path.join(parent, `.${path.basename(filePath)}.${randomBytes(8).toString("hex")}.tmp`);
  try {
    writeFileSync(temporary, content, { flag: "wx", mode: 0o600 });
    if (protect) setUserOnlyPermissions(temporary);
    renameSync(temporary, filePath);
    if (protect) setUserOnlyPermissions(filePath);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function collectFiles(repoRoot, relativePaths) {
  const files = [];
  for (const candidate of [...new Set(relativePaths.map(normalizeRelativePath))]) {
    assertNoSymlinkPath(repoRoot, candidate);
    const { normalized, resolved } = resolveRepoPath(repoRoot, candidate);
    if (!existsSync(resolved)) continue;
    if (!lstatSync(resolved).isFile()) fail("Approved secret path is not a file.");
    const content = readFileSync(resolved);
    files.push({ path: normalized, sha256: sha256(content), content: content.toString("base64") });
  }
  return files;
}

function encryptedBundleContent(project, files, passphrase, purpose) {
  const createdAt = new Date().toISOString();
  const payload = { project, createdAt, files };
  const metadata = { project, createdAt, fileCount: files.length, purpose };
  return `${JSON.stringify(buildEnvelope(payload, metadata, passphrase), null, 2)}\n`;
}

function getBackupRoot(project) {
  const stateRoot = process.env.LOCALAPPDATA || path.join(homedir(), ".local", "state");
  const stamp = new Date().toISOString().replaceAll(/[-:.TZ]/g, "");
  const nonce = randomBytes(4).toString("hex");
  return path.join(stateRoot, "ModulePortabilityBackups", project, `${stamp}-${nonce}-secret-import`);
}

function loadContext(options) {
  if (!options.repo || !options.config || !options.bundle) {
    fail("Secret transfer requires --repo, --config and --bundle.");
  }
  const repoRoot = path.resolve(options.repo);
  const config = readJson(path.resolve(options.config), "secret backend configuration");
  if (config.approved !== true || config.type !== "one-time-encrypted-transfer") {
    fail("The one-time encrypted transfer backend is not approved.");
  }
  const includePaths = Array.isArray(config.includePaths) ? config.includePaths : [];
  if (includePaths.length === 0) fail("Secret backend includePaths is empty.");
  return {
    repoRoot,
    project: getProjectName(repoRoot),
    includePaths: includePaths.map(normalizeRelativePath),
    bundlePath: path.resolve(options.bundle),
  };
}

function exportBundle(context, passphrase) {
  if (isInside(context.repoRoot, context.bundlePath)) {
    fail("Encrypted transfer bundles must be written outside the repository.");
  }
  const files = collectFiles(context.repoRoot, context.includePaths);
  if (files.length === 0) fail("No approved secret files exist to export.");
  atomicWrite(
    context.bundlePath,
    encryptedBundleContent(context.project, files, passphrase, "one-time-transfer"),
  );
  return {
    operation: "export",
    project: context.project,
    encryptedBundle: context.bundlePath,
    fileCount: files.length,
    valuesDisplayed: false,
  };
}

function importBundle(context, passphrase) {
  const envelope = readJson(context.bundlePath, "encrypted transfer bundle");
  const payload = openEnvelope(envelope, passphrase);
  if (payload.project !== context.project || envelope.metadata?.project !== context.project) {
    fail("Encrypted bundle belongs to a different project.");
  }
  if (!Array.isArray(payload.files) || payload.files.length === 0) {
    fail("Encrypted transfer bundle contains no files.");
  }

  const allowed = new Set(context.includePaths);
  const seen = new Set();
  const prepared = payload.files.map((file) => {
    const relativePath = normalizeRelativePath(file.path);
    if (!allowed.has(relativePath)) fail("Encrypted bundle contains a path not allowed by local configuration.");
    if (seen.has(relativePath)) fail("Encrypted bundle contains duplicate paths.");
    seen.add(relativePath);
    assertNoSymlinkPath(context.repoRoot, relativePath);
    const target = resolveRepoPath(context.repoRoot, relativePath).resolved;
    const content = Buffer.from(String(file.content || ""), "base64");
    if (sha256(content) !== file.sha256) fail("Encrypted bundle file checksum failed.");
    return { relativePath, target, content };
  });

  const existing = prepared.filter((file) => existsSync(file.target));
  let rollbackBundle = null;
  if (existing.length > 0) {
    const backupRoot = getBackupRoot(context.project);
    rollbackBundle = path.join(backupRoot, "pre-import.module-secrets.enc");
    const rollbackFiles = collectFiles(
      context.repoRoot,
      existing.map((file) => file.relativePath),
    );
    atomicWrite(
      rollbackBundle,
      encryptedBundleContent(context.project, rollbackFiles, passphrase, "pre-import-rollback"),
    );
  }

  for (const file of prepared) {
    atomicWrite(file.target, file.content, { overwrite: true, protect: true });
  }
  return {
    operation: "import",
    project: context.project,
    restoredFileCount: prepared.length,
    overwrittenFileCount: existing.length,
    encryptedRollbackBundle: rollbackBundle,
    valuesDisplayed: false,
  };
}

try {
  const { operation, options } = parseArgs(process.argv.slice(2));
  const context = loadContext(options);
  const passphrase = readPassphrase();
  const result = operation === "export" ? exportBundle(context, passphrase) : importBundle(context, passphrase);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`Secret transfer failed: ${error instanceof Error ? error.message : "Unknown error."}\n`);
  process.exitCode = 1;
}
