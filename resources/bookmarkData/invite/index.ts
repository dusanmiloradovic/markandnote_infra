export async function inviteToAThread(email:string,url:string,threadId:string){
  // TODO this has to check the existence of the users in cognito. If the user exists, it should just
  // call addUserToAThread function, and send an email to the user
  // if not, it should create pre-signed url or something like that to onboard the user and guide him to create an account
  //once he creates an account, it shows him the invite pate in the web application, and when he clicks on it, it actually goes there
  // there should be a list of contacts for every user, which will be presented on the front end as a choice for a user
}
