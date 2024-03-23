import {
  SendEmailCommand,
  SendEmailCommandInput,
  SendTemplatedEmailCommand,
  SESClient,
} from "@aws-sdk/client-ses";

const ses = new SESClient({ region: "us-east-1" });
const from = process.env.EMAIL_FROM;

export async function sendInviteToThread(
  destEmail: string,
  siteUrl: string,
  additionalMessage: string,
  inviter: string,
) {
  console.log(
    `Sending the message invite to the ${destEmail} for the ${siteUrl}`,
  );
  const body = `${inviter} invites you to the discussion on the site ${siteUrl}
  If you don't have the Tag This Site account, you need to go to https://tagthissite.com and register
  
  ${additionalMessage}
  `;
  const subject = `${inviter} invites you to the discussion on the site ${siteUrl}`;
  const sendEmailParams: SendEmailCommandInput = {
    Destination: { ToAddresses: [destEmail] },
    Message: { Subject: { Data: subject }, Body: { Text: { Data: body } } },
    Source: from,
  };

  console.log("Attempting to send the email");
  console.log(sendEmailParams);
  const result = await ses.send(new SendEmailCommand(sendEmailParams));
  console.log(result.$metadata!.httpStatusCode);
  console.log(`Email was sent to the dest email ${destEmail}`);
}

export async function sendWelcomeEmail(email: string, name: string) {
  console.log(`Sending welcome email for ${name} to ${email} from ${process.env.EMAIL_FROM} and template name ${process.env.WELCOME_TEMPLATE}`);
  const sendTemplatedEmailCommand = new SendTemplatedEmailCommand({
    Destination: { ToAddresses: [email] },
    Source: process.env.EMAIL_FROM,
    Template: process.env.WELCOME_TEMPLATE,
    TemplateData: `{"name":"${name}"}`,
  });
  await ses.send(sendTemplatedEmailCommand);
}
