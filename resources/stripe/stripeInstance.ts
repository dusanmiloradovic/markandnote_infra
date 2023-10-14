import Stripe from "stripe";
import {getSecretValue} from "./secretsCache";

let _stripe:Stripe|undefined;
export async function getStripe(){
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
