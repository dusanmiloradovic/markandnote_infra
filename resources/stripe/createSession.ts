import Stripe from "stripe";
import { getSecretValue } from "./secretsCache";
import {assignStripeId, getStripeId} from "../bookmarkData/userCheck";

let _stripe:Stripe|undefined;
async function getStripe(){
  if (_stripe){
    return _stripe;
  }
  const stripeKey = await getSecretValue("Secret");
  if (!stripeKey) {
    throw new Error("Invalid _stripe key");
  }
  _stripe = new Stripe(stripeKey, { apiVersion: "2023-08-16" });
  return _stripe;
}
async function createStripeUser(userId: string, email: string): Promise<string> {
  const stripe = await getStripe();
  const customer = await stripe.customers.create({
    email,
    metadata:{
      "external_user_id": userId
    }
  });
  const customerId =  customer.id;
  await assignStripeId(userId, email, customerId);
  return customerId;
}

export async function startSubscription(userId: string, email: string, priceId: string) {
  // check if the user exists in _stripe and if not create it, and then start a session

  const stripe = await getStripe();
  let stripeId = await  getStripeId(userId, email);
  if (!stripeId){
    stripeId = await createStripeUser(userId, email);
  }
  const customer = await stripe.customers.retrieve(stripeId);
  if (customer.deleted) {
    // the old customer is deleted, create a new customer
    stripeId = await createStripeUser(userId, email);
  }
  return  stripe.checkout.sessions.create({
    customer: stripeId,
    success_url: process.env.STRIPE_SUCCESS_URL!,
    cancel_url: process.env.STRIPE_CANCEL_URL,
    billing_address_collection: "auto",
    line_items: [
      {
        price: priceId,
        quantity: 1,
      },
    ],
    mode: "subscription",
  });

}
