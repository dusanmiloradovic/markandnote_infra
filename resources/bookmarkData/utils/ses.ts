import {SendEmailCommand, SendEmailCommandInput, SendRawEmailCommandInput, SESClient} from "@aws-sdk/client-ses";

const ses=new SESClient({region:"us-east-1"});
const from="jeffrey@tagthissite.com";


export function sendInviteToThread(destEmail:string, siteUrl:string, additionalMessage:string, inviter:string){
  console.log(`Sending the message invite to the ${destEmail} for the ${siteUrl}`);
  const Message=`${inviter} invites you to the discussion on the site ${siteUrl}
  If you don't have the Tag This Site account, you need to go to https://tagthissite.com and register
  
  ${additionalMessage}
  `
  const sendEmailParams: SendEmailCommandInput = {
    Destination: { ToAddresses:[destEmail]},
    Message: undefined,
    Source: from,
  };
  ses.send(new SendEmailCommand(sendEmailParams));
}
