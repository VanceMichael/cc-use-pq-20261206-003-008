export interface Identified { id:string }
export interface Center extends Identified {
  name:string;
  district:string;
  services:string[];
  languages:string[];
  monthlyBudget:number;
}

export interface Volunteer extends Identified {
  display:string;
  partner:string;
  status:"active"|"on_leave";
  enrolledAt:number;
}

export interface Credential extends Identified {
  volunteer:string;
  category:"language"|"training";
  subject:string;
  verifiedBy:string;
  start:number;
  end:number;
  revokedAt:number|null;
}

export interface Availability extends Identified {
  volunteer:string;
  start:number;
  end:number;
  districts:string[];
  cancelledAt:number|null;
}

export interface Position {
  id:string;
  kind:"guide"|"interpreter"|"lead";
  language:string|null;
  skills:string[];
  capacity:number;
  minimum:number;
}

export interface Duty extends Identified {
  center:string;
  service:string;
  title:string;
  positions:Position[];
  start:number;
  end:number;
  publishedAt:number|null;
  cancelledAt:number|null;
  cancellationReason:string|null;
  closedAt:number|null;
}

export interface Roster extends Identified {
  duty:string;
  position:string;
  volunteer:string;
  state:"invited"|"confirmed"|"withdrawn"|"finished";
  offeredAt:number;
  expires:number;
  acceptedAt:number|null;
  endedAt:number|null;
  reason:string|null;
}

export interface Visit extends Identified {
  roster:string;
  duty:string;
  volunteer:string;
  first:number;
  last:number|null;
  arrival:string;
  departure:string|null;
  recordedBy:string;
}

export interface Break extends Identified {
  visit:string;
  start:number;
  end:number;
  reason:string;
}

export interface ServiceRequest extends Identified {
  center:string;
  duty:string;
  service:string;
  language:string;
  summary:string;
  openedAt:number;
  completedAt:number|null;
  result:string|null;
  steward:string|null;
  volunteer:string|null;
  referral:string|null;
  state:"waiting"|"serving"|"referred"|"closed";
}

export interface Referral extends Identified {
  from:string;
  fromRequest:string;
  to:string;
  toDuty:string;
  offeredAt:number;
  expires:number;
  acceptedAt:number|null;
  refusedAt:number|null;
  reason:string|null;
  replacement:string|null;
}

export interface Credit extends Identified {
  visit:string;
  volunteer:string;
  center:string;
  duty:string;
  day:number;
  minutes:number;
  at:number;
  kind:"initial"|"correction";
  source:string;
  sheet:string|null;
}

export interface HoursSheet extends Identified {
  volunteer:string;
  from:number;
  until:number;
  creditIds:string[];
  issuedAt:number;
  minutes:number;
  voidedAt:number|null;
  reason:string|null;
}

export interface Expense extends Identified {
  center:string;
  visit:string;
  volunteer:string;
  receipt:string;
  incurredAt:number;
  submittedAt:number;
  cents:number;
  category:"transit"|"materials";
  state:"filed"|"approved"|"denied"|"paid";
  decision:string|null;
  decidedAt:number|null;
  paidAt:number|null;
  payment:string|null;
}

export interface MonthLimit extends Identified {
  center:string;
  month:number;
  cents:number;
  acceptedAt:number;
}

export interface Data {
  centers:Center;
  volunteers:Volunteer;
  credentials:Credential;
  availability:Availability;
  duties:Duty;
  roster:Roster;
  visits:Visit;
  breaks:Break;
  requests:ServiceRequest;
  referrals:Referral;
  credits:Credit;
  sheets:HoursSheet;
  expenses:Expense;
  budgets:MonthLimit;
  workshops:Workshop;
  registrations:Registration;
  kits:Kit;
  loans:KitLoan;
  appointments:Appointment;
  closures:ClosureReport;
  agreements:PartnerAgreement;
  commitments:PartnerCommitment;
  publications:Publication;
}

export interface Workshop extends Identified {
  site:string;
  skill:string;
  title:string;
  start:number;
  end:number;
  trainer:string;
  seats:number;
  validDays:number;
  state:"open"|"closed"|"cancelled";
  closedAt:number|null;
}
export interface Registration extends Identified {
  workshop:string;
  volunteer:string;
  registeredAt:number;
  state:"reserved"|"withdrawn"|"qualified"|"unsuccessful"|"absent";
  confirmedAt:number|null;
  certificate:string|null;
  resultRef:string|null;
}
export interface Kit extends Identified {
  center:string;
  category:string;
  condition:"usable"|"inspection"|"retired";
  custody:string|null;
  description:string;
}
export interface KitLoan extends Identified {
  center:string;
  visit:string;
  volunteer:string;
  kits:string[];
  borrowedAt:number;
  due:number;
  returnedAt:number|null;
  departure:string;
  receipt:string|null;
  reports:Array<{id:string;condition:"usable"|"inspection"}>;
}

export interface Appointment extends Identified {
  center:string;
  duty:string;
  language:string;
  windowStart:number;
  windowEnd:number;
  contactCode:string;
  createdAt:number;
  status:"scheduled"|"arrived"|"cancelled"|"missed";
  request:string|null;
  processedAt:number|null;
  waiver:string|null;
}

export interface ClosureReport extends Identified {
  duty:string;
  site:string;
  openedBy:string;
  start:number;
  end:number|null;
  cause:string;
}

export interface PartnerAgreement extends Identified {
  partner:string;
  site:string;
  from:number;
  until:number;
  services:string[];
  limit:number;
  closedAt:number|null;
  closedReason:string|null;
}

export interface PartnerCommitment extends Identified {
  agreement:string;
  duty:string;
  position:string;
  seats:number;
  reservedAt:number;
  releasedAt:number|null;
  releaseReason:string|null;
}

export interface Publication extends Identified {
  site:string;
  title:string;
  at:number;
  validUntil:number;
  affected:string[];
  description:string;
  successor:string|null;
  retiredAt:number|null;
}
