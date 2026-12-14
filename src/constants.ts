/**
 * Constants shared by the GigaChat provider modules.
 *
 * Endpoints and scopes follow the public GigaChat OpenAPI description:
 * https://developers.sber.ru/docs/files/openapi/gigachat/api.yml
 */

/** Provider id used by pi for auth.json entries, model references and `--provider`. */
export const PROVIDER_ID = "gigachat";

/** Display name shown in `/login`, `/model` and provider status output. */
export const PROVIDER_NAME = "GigaChat";

/**
 * API id of the chat implementation. It is not one of pi's built-in wire
 * protocols, so pi dispatches every GigaChat model to our own stream logic.
 */
export const API_ID = "gigachat-chat";

/** Default REST root. Chat completions live at `${baseUrl}/chat/completions`. */
export const DEFAULT_BASE_URL = "https://api.giga.chat/v1";

/** Default OAuth endpoint that exchanges the Authorization key for an access token. */
export const DEFAULT_AUTH_URL = "https://ngw.devices.sberbank.ru:9443/api/v2/oauth";

/** Sent with every request; GigaChat recommends identifying the client. */
export const USER_AGENT = "pi-gigachat-models/0.4.1";

/** Environment variables read when no credential is stored by `/login`. */
export const ENV = {
	/** Authorization key (Base64 of client_id:client_secret). Same name as the official SDK. */
	credentials: "GIGACHAT_CREDENTIALS",
	/** Alias for the Authorization key. */
	authorizationKey: "GIGACHAT_AUTHORIZATION_KEY",
	/** Ready-made access token; skips the token exchange entirely. */
	accessToken: "GIGACHAT_ACCESS_TOKEN",
	/** API scope, see {@link GigaChatScope}. */
	scope: "GIGACHAT_SCOPE",
	/** REST root override. */
	baseUrl: "GIGACHAT_BASE_URL",
	/** OAuth endpoint override. */
	authUrl: "GIGACHAT_AUTH_URL",
	/** Extra PEM files trusted in addition to the bundled Russian Trusted CA. */
	caBundle: "GIGACHAT_CA_BUNDLE",
	/** Optional `X-Client-ID`; GigaChat scopes file access to this value. */
	clientId: "GIGACHAT_CLIENT_ID",
	/** Chat model that will run the `image_generate` tool, see `imagegen.ts`. */
	imageModel: "GIGACHAT_IMAGE_MODEL",
} as const;

/**
 * Key of the provider-scoped env entry that stores the chosen scope inside the
 * credential written by `/login`. Pi passes it back through `Credential.env`.
 */
export const CREDENTIAL_SCOPE_KEY = "GIGACHAT_API_SCOPE";

/**
 * Key of the provider-scoped env entry that marks a credential whose `key` is
 * already a resolved access token rather than an Authorization key.
 *
 * Pi resolves the credential before the network phase of a model-catalog
 * refresh and hands the *result* to `fetchModels`, so a refresh sees the access
 * token that `resolve()` returned. Without the marker that token would be
 * exchanged again as if it were an Authorization key, which GigaChat rejects
 * with `Can't decode 'Authorization' header`.
 *
 * The marker is an internal detail: it is set in memory by `resolve()` and is
 * never written to `auth.json` or read from the process environment, so it
 * deliberately does not appear in {@link ENV}.
 */
export const CREDENTIAL_RESOLVED_TOKEN_KEY = "GIGACHAT_RESOLVED_ACCESS_TOKEN";

/** Value stored under {@link CREDENTIAL_RESOLVED_TOKEN_KEY} when it is set. */
export const CREDENTIAL_RESOLVED_TOKEN_VALUE = "1";

/** API scopes documented by GigaChat. */
export type GigaChatScope = "GIGACHAT_API_PERS" | "GIGACHAT_API_B2B" | "GIGACHAT_API_CORP";

/** Scope assumed when neither the credential nor the environment names one. */
export const DEFAULT_SCOPE: GigaChatScope = "GIGACHAT_API_PERS";

/** Every supported scope, in the order shown by the `/login` prompt. */
export const SCOPES: readonly GigaChatScope[] = ["GIGACHAT_API_PERS", "GIGACHAT_API_B2B", "GIGACHAT_API_CORP"];

export function isGigaChatScope(value: string | undefined): value is GigaChatScope {
	return value === "GIGACHAT_API_PERS" || value === "GIGACHAT_API_B2B" || value === "GIGACHAT_API_CORP";
}