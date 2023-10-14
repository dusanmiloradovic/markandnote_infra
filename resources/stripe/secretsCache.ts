import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";

const client = new SecretsManagerClient({ region: "us-east-1" });

type SecretKey = "Publishable" | "Secret" | "WebHookSignature";

const secretManagerCache: Record<SecretKey, string | undefined> = {
  Publishable: undefined,
  Secret: undefined,
  WebHookSignature: undefined,
};

export async function getSecretValue(
  SecretId: SecretKey
): Promise<string | undefined> {
  if (secretManagerCache[SecretId]) {
    return secretManagerCache[SecretId];
  }
  const command = new GetSecretValueCommand({
    SecretId: process.env.SECRET_NAME,
  });
  const rez = await client.send(command);
  if (!rez.SecretString) {
    return undefined;
  }
  const rezObj = JSON.parse(rez.SecretString);
  secretManagerCache[SecretId] = rezObj[SecretId];
  return rezObj[SecretId];
}
