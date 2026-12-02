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

export const FIXTURES: readonly FixtureDocument[] = [
  { name: "rental-agreement.md", text: rentalAgreement },
  { name: "employment-contract.md", text: employmentContract },
  { name: "travel-itinerary.md", text: travelItinerary },
];

export const FLAGSHIP_PROMPT =
  "Analyze these documents. Identify my financial obligations, important deadlines and potential conflicts. Create and save a prioritized action plan.";

export function fixtureByName(name: string): FixtureDocument | undefined {
  return FIXTURES.find((document) => document.name === name);
}
