// Workflow 1 · "Compose message"
// Turns the minimal Convex event into a short, human message.
// Only fields Convex sent are used: recipient first name + email, tool name, dates.
const e = $json.event;
const r = e.recipient;
const tool = e.loan.toolName;
const dates = `${e.loan.startDate} → ${e.loan.endDate}`;
const app = $env.LENDLOOP_APP_URL || 'http://localhost:3000';

const templates = {
  'loan.requested': {
    subject: `New request to borrow your ${tool}`,
    text: `Hi ${r.firstName}, a neighbor would like to borrow your ${tool} (${dates}). Approve or decline it here: ${app}/incoming`,
  },
  'loan.cancelled': {
    subject: `Request for your ${tool} was cancelled`,
    text: `Hi ${r.firstName}, the request to borrow your ${tool} (${dates}) was cancelled by the borrower. No action needed.`,
  },
  'loan.approved': {
    subject: `Approved: you can borrow the ${tool}`,
    text: `Hi ${r.firstName}, good news — your request to borrow the ${tool} (${dates}) was approved. Details: ${app}/requests`,
  },
  'loan.declined': {
    subject: `Request for the ${tool} was declined`,
    text: `Hi ${r.firstName}, sorry — your request to borrow the ${tool} (${dates}) was declined. Other tools: ${app}/browse`,
  },
  'loan.listing_removed': {
    subject: `The ${tool} is no longer available`,
    text: `Hi ${r.firstName}, the ${tool} listing was removed, so your request (${dates}) was cancelled.`,
  },
  'loan.returned': {
    subject: `Thanks for returning the ${tool}`,
    text: `Hi ${r.firstName}, the lender marked the ${tool} as returned. Thanks for being a good neighbor!`,
  },
};

const message = templates[e.type];
if (!message) throw new Error(`Unknown event type: ${e.type}`);

return {
  json: {
    eventId: e.eventId,
    type: e.type,
    to: r.email,
    subject: message.subject,
    text: message.text,
  },
};
