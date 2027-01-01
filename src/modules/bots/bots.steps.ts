import type { BotKey } from "./bots.types";

/** For each task of a bot: what a person can do with it, and what happens after. What it is stands in the task's hint. */
export type Steps = { do: string; next: string; /** The work is a button only some people have. */ button?: true };

export const BOT_STEPS: Record<BotKey, Record<string, Steps>> = {
  health: {
    redo: { button: true, do: "Make a job for this vehicle, or press Approve all for the whole list.", next: "The job waits in Dispatch and jobs until a technician gets it. The vehicle leaves this list." },
    fault: { button: true, do: "Make a repair job. The last column says what to repair.", next: "A technician repairs it. The vehicle leaves this list when the device stops reporting the fault." },
    long: { button: true, do: "Ask if the vehicle still runs. If it does, make a job to repair the device. If not, have the device taken out.", next: "After the visit the vehicle is online again, or its device goes back to the store." },
    never: { button: true, do: "Make a job to check the wiring, the SIM and the device number.", next: "Once the device sends its first signal, the vehicle counts as online." },
    silent: { button: true, do: "Make a job to test the camera and its alerts.", next: "Once an alert comes in, the vehicle leaves this list." },
    ask: { do: "Press Copy message and send it to the transporter by WhatsApp or email. With No transporter, find out who runs these vehicles first.", next: "If a vehicle stays offline for more than 10 days, the bot moves it to the list for a technician visit." },
  },
  safety: {
    risk: { button: true, do: "Open a follow-up for the vehicle and speak to the transporter about the driver.", next: "The follow-up stays open until someone writes down the result and closes it." },
    noisy: { do: "Look at the alerts. If they are false, have the camera checked.", next: "When the false alerts stop, the vehicle leaves this list." },
    old: { do: "Open the follow-up, ask the transporter for news and write it down.", next: "Close it once the matter is settled. Until then it comes back here after a week without news." },
  },
  dispatch: {
    assign: { button: true, do: "Check the technician and time the bot suggests, then press Give.", next: "The technician gets a notification and sees the job in My jobs." },
    late: { button: true, do: "Press Plan again to use the new time the bot suggests, or open the job to choose your own.", next: "The technician sees the new time in My jobs." },
  },
  requests: {
    new: { button: true, do: "Read the request and press Make work order.", next: "The work order waits in Dispatch and jobs for a technician." },
    double: { button: true, do: "Compare the request with the job named here. Cancel the request if it is the same work.", next: "A cancelled request leaves the queue. If it is different work, make a work order." },
  },
  installations: {
    ready: { button: true, do: "Look at the pictures and details, then approve.", next: "The record is completed and counts as finished work." },
    wrong: { button: true, do: "Send it back. The technician sees what is missing.", next: "The technician corrects it, and it comes back for approval." },
    held: { button: true, do: "Press Remind to notify the technician.", next: "Once it is corrected, it comes back for approval." },
    poor: { button: true, do: "Open the record to see what is missing, and send it back if it is needed.", next: "The technician completes it, and it comes back for approval." },
  },
  service: {
    plan: { button: true, do: "Press Plan to make a service job for the vehicle.", next: "The job waits for a technician. After the visit the vehicle counts as serviced this quarter." },
    log: { do: "Open the vehicle and log the visit from the finished job.", next: "Once the visit is submitted, the vehicle counts as serviced." },
    submit: { button: true, do: "Check the record and press Submit.", next: "The visit counts, and it can be billed." },
    poor: { button: true, do: "Remind the technician to finish the visit, or complete it yourself.", next: "Once it is complete, it can be submitted." },
  },
  visits: {
    assign: { button: true, do: "Check the technician and time the bot suggests, then press Give.", next: "A job is made, and the technician sees it in My jobs." },
    late: { button: true, do: "Remind the technician, or change the technician or day on the Plan visits screen.", next: "The visit leaves this list when the technician starts." },
    finish: { do: "Open the visit and fill in what was done.", next: "Once it is submitted, the visit counts in the reports." },
  },
  fleet: {
    install: { button: true, do: "Make an installation job for the vehicle.", next: "Once the device is fitted, the vehicle becomes active and is watched." },
    fitted: { do: "Compare the device number with the one on the vehicle.", next: "The next vehicle sync puts the device on this vehicle." },
    unknown: { button: true, do: "Check the number plate, then press Add.", next: "The vehicle appears in the fleet list with its visits." },
    wrong: { do: "Open the vehicle and compare its number with the real plate.", next: "With the right number, monitoring can find the vehicle." },
    double: { do: "Open both and decide which one is right.", next: "With only one left, visits and counters are correct." },
    gaps: { do: "Open the vehicle and fill in what is missing.", next: "The vehicle then shows in the right fleet, region and reports." },
  },
  billing: {
    late: { button: true, do: "Send the bill for this visit, then press Mark as billed.", next: "The visit moves to the billed list." },
    now: { button: true, do: "Send the bill for this visit, then press Mark as billed.", next: "The visit moves to the billed list." },
    challan: { do: "Ask the technician or transporter for the challan and add it to the visit.", next: "The visit then moves to the list that is ready to bill." },
  },
  invoices: {
    draft: { button: true, do: "Press Make draft. Nothing is sent to the customer.", next: "Check the draft and its prices, then send the invoice yourself." },
    late: { do: "Open the invoice and remind the customer.", next: "Record the payment when it arrives, and the invoice leaves this list." },
    qa: { do: "Open the job, check the work and close it.", next: "A closed job can be invoiced." },
    empty: { do: "Open the job and add the work or parts to charge, if any.", next: "The bot then offers a draft invoice." },
  },
  nd: {
    redo: { button: true, do: "Make a job to send a technician to repair the device.", next: "If the device comes online again, the task closes. If it stays offline much longer, it moves to Take out." },
    removal: { button: true, do: "Make a job to take the device off the vehicle.", next: "The device goes back to the store for checking and can be used again." },
    again: { button: true, do: "Read what the last visit found, then make a new job.", next: "The task stays open until the device is online or taken out." },
    idle: { do: "Open the list, tick the vehicles and choose: Take device out, It is permanent, or Leave for now.", next: "Take device out sends it to the removals team. A permanent device is then watched for being offline." },
    odd: { do: "Open the list and correct the vehicle or device number.", next: "The bot can then watch the device." },
  },
};
