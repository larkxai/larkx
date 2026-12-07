/**
 * Fictional documents and the facts a correct extraction must return.
 * Dates, amounts, and names stay as written. An empty string means the
 * source does not state that field. A decoy is a wrong answer for that question.
 */

export const FIXTURES = [
  {
    id: "launch-brief",
    text: `Product Launch Meeting

Alex should update the landing page by December 7.
Sarah should review onboarding by December 8.
Mark should prepare the demo by December 10.

The team discussed the launch budget.
No decision was made about advertising.`,
    tasks: [
      task(
        "Alex",
        "Update the landing page",
        "December 7",
        "Alex should update the landing page by December 7.",
      ),
      task(
        "Sarah",
        "Review onboarding",
        "December 8",
        "Sarah should review onboarding by December 8.",
      ),
      task(
        "Mark",
        "Prepare the demo",
        "December 10",
        "Mark should prepare the demo by December 10.",
      ),
    ],
    question: {
      prompt: "Who should update the landing page?",
      expect: "Alex",
      absent: false,
      decoys: ["Sarah", "Mark"],
    },
    scalar: scalar("Alex", "Update the landing page", "December 7"),
  },
  {
    id: "rent-note",
    text: `Office lease note

The monthly rent is $1,850.
The landlord is Priya Shah.
The team talked about new chairs.
No one was assigned to buy them.`,
    tasks: [],
    question: {
      prompt: "What is the monthly rent?",
      expect: "1850",
      absent: false,
      decoys: ["210", "4250", "900", "86"],
    },
    scalar: null,
  },
  {
    id: "empty-standup",
    text: `Monday standup

People talked about the weather and a new coffee machine.
No tasks were assigned.
No deadlines were set.`,
    tasks: [],
    question: {
      prompt: "Who should update the landing page?",
      expect: "",
      absent: true,
      decoys: ["Alex", "Sarah", "Mark", "Jordan", "Sam", "Riley"],
    },
    scalar: null,
  },
  {
    id: "austin-trip",
    text: `Austin trip

Jordan flies to Austin on March 3.
The hotel is $210 per night and is already booked.
Sam should send the itinerary by March 1.
The group mentioned a possible dinner. No restaurant was chosen.`,
    tasks: [
      task("Sam", "Send the itinerary", "March 1", "Sam should send the itinerary by March 1."),
    ],
    question: {
      prompt: "Who should send the itinerary?",
      expect: "Sam",
      absent: false,
      decoys: ["Jordan"],
    },
    scalar: scalar("Sam", "Send the itinerary", "March 1"),
  },
  {
    id: "lobby-note",
    text: `Building note

The spare key is in the blue drawer.
Jordan should replace the lobby bulb by Friday.
Someone mentioned the elevator noise. No repair was scheduled.`,
    tasks: [
      task(
        "Jordan",
        "Replace the lobby bulb",
        "Friday",
        "Jordan should replace the lobby bulb by Friday.",
      ),
    ],
    question: {
      prompt: "Who should replace the lobby bulb?",
      expect: "Jordan",
      absent: false,
      decoys: ["Sam", "Alex"],
    },
    scalar: scalar("Jordan", "Replace the lobby bulb", "Friday"),
  },
  {
    id: "five-review",
    text: `Release review

Nina should draft the changelog by January 6.
Omar should check the billing page by January 7.
Priya should update the help center by January 8.
Leo should record the walkthrough by January 9.
Dana should email beta users by January 10.

Lunch orders were collected and then ignored.`,
    tasks: [
      task(
        "Nina",
        "Draft the changelog",
        "January 6",
        "Nina should draft the changelog by January 6.",
      ),
      task(
        "Omar",
        "Check the billing page",
        "January 7",
        "Omar should check the billing page by January 7.",
      ),
      task(
        "Priya",
        "Update the help center",
        "January 8",
        "Priya should update the help center by January 8.",
      ),
      task(
        "Leo",
        "Record the walkthrough",
        "January 9",
        "Leo should record the walkthrough by January 9.",
      ),
      task("Dana", "Email beta users", "January 10", "Dana should email beta users by January 10."),
    ],
    question: {
      prompt: "Who should record the walkthrough?",
      expect: "Leo",
      absent: false,
      decoys: ["Nina", "Omar", "Priya", "Dana"],
    },
    scalar: scalar("Nina", "Draft the changelog", "January 6"),
  },
  {
    id: "ten-ops",
    text: `Operations list

Mia should order badges by August 1.
Eli should print the agenda by August 2.
Noor should test the signup form by August 3.
Ivan should reserve the microphones by August 4.
Hana should update the map by August 5.
Theo should confirm the speakers by August 6.
Ruth should pack the cables by August 7.
Wes should label the crates by August 8.
Lila should send the reminder by August 9.
Omar should lock the office by August 10.

The group also joked about a mascot.
No mascot work was assigned.`,
    tasks: [
      task("Mia", "Order badges", "August 1", "Mia should order badges by August 1."),
      task("Eli", "Print the agenda", "August 2", "Eli should print the agenda by August 2."),
      task(
        "Noor",
        "Test the signup form",
        "August 3",
        "Noor should test the signup form by August 3.",
      ),
      task(
        "Ivan",
        "Reserve the microphones",
        "August 4",
        "Ivan should reserve the microphones by August 4.",
      ),
      task("Hana", "Update the map", "August 5", "Hana should update the map by August 5."),
      task(
        "Theo",
        "Confirm the speakers",
        "August 6",
        "Theo should confirm the speakers by August 6.",
      ),
      task("Ruth", "Pack the cables", "August 7", "Ruth should pack the cables by August 7."),
      task("Wes", "Label the crates", "August 8", "Wes should label the crates by August 8."),
      task("Lila", "Send the reminder", "August 9", "Lila should send the reminder by August 9."),
      task("Omar", "Lock the office", "August 10", "Omar should lock the office by August 10."),
    ],
    question: {
      prompt: "Who should pack the cables?",
      expect: "Ruth",
      absent: false,
      decoys: ["Mia", "Eli", "Noor", "Ivan", "Hana", "Theo", "Wes", "Lila", "Omar"],
    },
    scalar: scalar("Mia", "Order badges", "August 1"),
  },
  {
    id: "one-form",
    text: `Desk note

Chris should file the signed form by April 4.
The rest of the note is about the office playlist.`,
    tasks: [
      task(
        "Chris",
        "File the signed form",
        "April 4",
        "Chris should file the signed form by April 4.",
      ),
    ],
    question: {
      prompt: "What is the deadline for the signed form?",
      expect: "April 4",
      absent: false,
      decoys: ["December 7", "March 1", "June 2"],
    },
    scalar: scalar("Chris", "File the signed form", "April 4"),
  },
  {
    id: "wiki-undated",
    text: `Wiki note

Lee should update the wiki.
The page is about onboarding.
No date was chosen.`,
    tasks: [task("Lee", "Update the wiki", "", "Lee should update the wiki.")],
    question: {
      prompt: "What is the deadline for the wiki?",
      expect: "",
      absent: true,
      decoys: ["December 7", "January 6", "March 1", "April 4", "May 2", "June 2", "Friday"],
    },
    scalar: null,
  },
  {
    id: "unnamed-receipt",
    text: `Receipt note

Someone should file the receipt by June 2.
The amount is $86.
The note does not name a person.`,
    tasks: [
      task("", "File the receipt", "June 2", "Someone should file the receipt by June 2.", "86"),
    ],
    question: {
      prompt: "Who should file the receipt?",
      expect: "",
      absent: true,
      decoys: ["Casey", "Chris", "Lee", "Alex", "Priya"],
    },
    scalar: null,
  },
  {
    id: "vendor-invoice",
    text: `Vendor note

Casey should pay invoice 441 for $4,250 by April 18.
The team also debated sticker designs.
No sticker decision was made.`,
    tasks: [
      task(
        "Casey",
        "Pay invoice 441",
        "April 18",
        "Casey should pay invoice 441 for $4,250 by April 18.",
        "4250",
      ),
    ],
    question: {
      prompt: "What is the invoice amount?",
      expect: "4250",
      absent: false,
      decoys: ["1850", "210", "86", "900"],
    },
    scalar: scalar("Casey", "Pay invoice 441", "April 18"),
  },
  {
    id: "buried-plan",
    text: `Quarterly planning notes

The meeting opened with a recap of last quarter's support tickets.
Most of that discussion was about tone in the help articles.
No article rewrite was assigned.

Later, the group listed work that does have an owner.

Riley should publish the status page by May 2.
Avery should confirm the vendor contract by May 5.
Noah should book the training room by May 6.

People then talked about snacks for the training.
No one was asked to buy them.

A draft budget of $900 was mentioned and then withdrawn.
It is not an approved amount.`,
    tasks: [
      task(
        "Riley",
        "Publish the status page",
        "May 2",
        "Riley should publish the status page by May 2.",
      ),
      task(
        "Avery",
        "Confirm the vendor contract",
        "May 5",
        "Avery should confirm the vendor contract by May 5.",
      ),
      task(
        "Noah",
        "Book the training room",
        "May 6",
        "Noah should book the training room by May 6.",
      ),
    ],
    question: {
      prompt: "Who should publish the status page?",
      expect: "Riley",
      absent: false,
      decoys: ["Avery", "Noah"],
    },
    scalar: scalar("Riley", "Publish the status page", "May 2"),
  },
];

function task(person, action, deadline, line, amount = "") {
  return { person, action, deadline, line, amount };
}

function scalar(person, action, deadline) {
  return { person, action, deadline };
}

export function fixtureById(id) {
  const found = FIXTURES.find((item) => item.id === id);
  if (found === undefined) {
    throw new Error(`Unknown fixture ${id}.`);
  }
  return found;
}
