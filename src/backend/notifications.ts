/** Email delivery is intentionally paused while the agency replaces its mail provider.
 * Enquiries, bookings and agreement acceptances continue to be stored in the app.
 */
export async function notifyWebsiteOwner(_db:any,_env:any,_clientId:string,_websiteId:string,_subject:string,_message:string):Promise<void>{}
export async function notifyEnquiryCustomer(_db:any,_env:any,_websiteId:string,_recipient:string,_businessName:string):Promise<boolean>{return false;}
export async function notifyWebsiteOwnerSms(_db:any,_env:any,_clientId:string,_websiteId:string,_message:string):Promise<void>{}
