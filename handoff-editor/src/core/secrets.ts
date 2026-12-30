export class PathError extends Error {}

/** Files that usually hold secrets. Their contents are never sent to the AI. */
export function isSecretFile(filePath: string): boolean {
  const name = filePath.split(/[\\/]/).at(-1)!.toLowerCase();
  if (/^\.env(\..+)?$/.test(name)) return !/\.(example|sample|template)$/.test(name);
  return /\.(pem|key|pfx|p12|keystore)$/.test(name) || /^(id_(rsa|dsa|ecdsa|ed25519)|\.npmrc|\.netrc|credentials(\.json)?)$/.test(name);
}
