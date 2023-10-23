import { getUserDbData } from "../userCheck/index";
import { getStripe } from "./stripeInstance";

export async function upgradeStripeSubscription(
  userId: string,
  email: string,
  priceId: string
) {
  // according to the documentation, this should be available through customer portal, but for API-created subscriptions
  // it seems it's not
  const userDbInfo = await getUserDbData(userId, email);
  const stripeId = userDbInfo?.stripeId;
  if (!stripeId) {
    throw new Error("User doesn't have the active subscription");
  }
  const existingTier = userDbInfo?.usertype;
  if (existingTier === "freeTier") {
    throw new Error("Can't upgrade a subscription for a non-paying user");
  }
  const stripe = await getStripe();
  const customer = await stripe.customers.retrieve(stripeId);
  if (!customer || customer.deleted) {
    throw new Error("Customer doesn't exist in Stripe");
  }
  const subscriptions = await stripe.subscriptions.list({
    customer: stripeId,
  });
  if (!subscriptions?.data || subscriptions.data.length === 0) {
    throw new Error("No active subscriptions");
  }
  const itemId = subscriptions.data[0].items?.data[0].id;
  const subscriptionItem = await stripe.subscriptionItems.update(itemId, {
    price: priceId,
  });
  const subscriptionId = subscriptionItem.subscription;
  await stripe.subscriptions.update(subscriptionId, {
    billing_cycle_anchor: "now",
  });
  // webhook should update the subscription when the invoice is created
}
