export interface FixtureDocument {
  readonly name: string;
  readonly text: string;
}

export const rentalAgreement = `# Residential Rental Agreement

Landlord: North Quay Lettings.
Tenant: The resident named in this demonstration.

Monthly rent: €1,200.
Security deposit: €2,400.
Deposit deadline: December 10, 2026.
Move-in date: December 15, 2026.

The deposit is a one-time payment and must clear before the keys are released. Monthly rent begins on the move-in date and is due on the first day of each month.
`;

export const employmentContract = `# Employment Contract

Employer: Harbor and Pine Studio.
Role: Product designer.

Monthly net salary: €3,500.
Employment starts: December 15, 2026.
First salary payment: January 5, 2027.
Required employment documents due: December 12, 2026.

Salary is monthly income paid in arrears. The first salary payment is the first date this income is available.
`;

export const travelItinerary = `# Travel Itinerary

Traveler: The resident named in this demonstration.
Trip: Lisbon client visit.

Departure: January 20, 2027.
Return: January 23, 2027.
Estimated hotel cost: €480 due January 20, 2027.

The hotel cost is a one-time expense. It is due on the departure date, after the first salary payment.
`;

export const meetingNotes = `# Product Launch Meeting

Date: December 4, 2026

We discussed the upcoming product launch.

Action items:

- Alex should update the landing page by December 7.
- Sarah should review the onboarding design by December 8.
- Prepare the product demonstration video by December 10.
- Send the updated proposal to the client by December 11.
- Schedule a follow-up meeting for December 14.

The team agreed to prioritize the landing page and product demonstration.
`;

export const MEETING_NOTES: FixtureDocument = {
  name: "meeting-notes.md",
  text: meetingNotes,
};

export const FIXTURES: readonly FixtureDocument[] = [MEETING_NOTES];

export const ADVANCED_FIXTURES: readonly FixtureDocument[] = [
  { name: "rental-agreement.md", text: rentalAgreement },
  { name: "employment-contract.md", text: employmentContract },
  { name: "travel-itinerary.md", text: travelItinerary },
];

export const FLAGSHIP_PROMPT = "Summarize this document and create a checklist.";

export const SUMMARY_PROMPT = "Summarize this document.";

export function fixtureByName(name: string): FixtureDocument | undefined {
  return FIXTURES.find((document) => document.name === name);
}
