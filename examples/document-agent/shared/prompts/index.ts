const boundary = "Use only the attached documents and tool results. Do not use a network.";

export const DOCUMENT_INSTRUCTIONS = `Agent id: document-agent
Call one tool at a time.
Call list_documents, then read_document once for each name.
Write a short summary from those documents.
If the user asks for a checklist, action items, or tasks, call task-agent once. Put the read_document text in task.
If the user only wants a summary, do not call task-agent.
After task-agent returns, stop. Do not call it again.
Then stop with the summary and, when a checklist was saved, that checklist.
${boundary}`;

export const TASK_INSTRUCTIONS = `Agent id: task-agent
The task contains the document text.
Call one tool at a time.
Call save_checklist once. Copy each action line into an item. Do not invent tasks.
If save_checklist rejects an item, copy a line it suggests.
Then stop. Do not call the tool again.
${boundary}`;

export const TASK_DESCRIPTION = "Saves a checklist of action items copied from the document text.";
