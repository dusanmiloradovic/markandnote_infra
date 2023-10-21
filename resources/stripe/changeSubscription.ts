import {getStripeId} from "../userCheck/index";
import {getStripe} from "./stripeInstance";

export async function changeSubscription(userId: string, email: string){
    const stripeId = await  getStripeId(userId, email);
    if (!stripeId){
        throw new Error("Stripe ID doesn't exist for a user");
    }
    const stripe = await getStripe();
    const portalSession  = await stripe.billingPortal.sessions.create({
        customer: stripeId,
        return_url: process.env.STRIPE_RETURN_URL,
    });
    return portalSession.url;
}
