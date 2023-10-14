import { APIGatewayProxyEventHeaders } from "aws-lambda";
import Stripe from "stripe";
import { getStripe } from "./stripeInstance";
import { getSecretValue } from "./secretsCache";

export async function processWebhookEvent(
  headers: APIGatewayProxyEventHeaders,
  body: string
) {
  const stripe = await getStripe();
  const webhookSignature = await getSecretValue("WebHookSignature");
  const validEvent: Stripe.Event = stripe.webhooks.constructEvent(
    body,
    headers["Stripe-Signature"]!,
    webhookSignature!
  );
  console.log("Got the stripe event");
  console.log(validEvent);
}
