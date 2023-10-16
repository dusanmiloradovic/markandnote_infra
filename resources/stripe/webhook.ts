import { APIGatewayProxyEventHeaders } from "aws-lambda";
import Stripe from "stripe";
import { getStripe } from "./stripeInstance";
import { getSecretValue } from "./secretsCache";
import { assignTier, getDbUserFromEmail } from "../userCheck";

const tierProductMapping: Record<string, "tier1" | "tier2" | "tier3"> = {};
tierProductMapping[process.env.STRIPE_PRODUCT_ID_TIER1!] = "tier1";
tierProductMapping[process.env.STRIPE_PRODUCT_ID_TIER2!] = "tier2";
tierProductMapping[process.env.STRIPE_PRODUCT_ID_TIER3!] = "tier3"; //doesn't exist yet

async function proceedPaidSubscription(validEvent: Stripe.Event) {
  const stripe = await getStripe();
  const data: any = validEvent.data.object;
  const subscriptionId = data["subscription"];
  const customerEmail = data["customer_email"];
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const currentPeriodEnds = subscription.current_period_end * 1000;
  const product = subscription.items.data[0].plan.product as string;
  const tier = tierProductMapping[product];
  console.log(`Got the product ${product}, but the product id env ${process.env.STRIPE_PRODUCT_ID_TIER2}`);
  if (!tier) {
    console.error(`Invalid product ${product}`);
    return;
  }
  const dbUser = await getDbUserFromEmail(customerEmail);
  if (!dbUser) {
    console.error(`Invalid user email ${customerEmail}`);
    return;
  }
  await assignTier({
    userId: dbUser.user,
    email: customerEmail,
    tier,
    validUntil: currentPeriodEnds,
  });
  console.log(
    `For the user ${customerEmail} received payment for the product ${product} , nextPayment on ${new Date(
      currentPeriodEnds
    )}`
  );
}

export async function processWebhookEvent(
  headers: APIGatewayProxyEventHeaders,
  body: string
) {
  const stripe = await getStripe();
  const webhookSignature = await getSecretValue("WebHookSignature");
  const validEvent: Stripe.Event = stripe.webhooks.constructEvent(
    body,
    headers["stripe-signature"]!,
    webhookSignature!
  );
  console.log("Got the stripe event");
  console.log(validEvent);
  if (validEvent.type === "invoice.payment_succeeded") {
    await proceedPaidSubscription(validEvent);
  }
}
