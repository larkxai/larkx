# Completion policies and structured output

Desktop CPU only. These runs do not say what a phone will do. Twelve fixtures are not a reliability claim. The weights are unchanged.

The question was whether a small local model finishes more of these extraction tasks when the application decides when a run ends and which text may become a tool call. The twelve fixtures, the three Q4_K_M files, and the strict scorer are the ones in [RESULTS.md](RESULTS.md). This file does not replace those measurements.

## Policies

All four policies use one LarkX agent, `maxIterations` 4, `maxToolCalls` 3, and `maxContextChars` 12000. The runtime still executes the tool and stores the result. The policy lives in the benchmark model wrapper.

| Id           | What the model does                                                   | What the application does                                                                                                                                                                        |
| ------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A autonomous | Calls `save_checklist` and chooses when to stop.                      | Executes every schema-valid call. Does not turn other text into a call.                                                                                                                          |
| B terminal   | Calls `commit_checklist` once.                                        | Returns `stop` on the next model turn only after that call's successful result is already in the history. An invalid call does not end the run.                                                  |
| C structured | Replies with one JSON object. Tools are not offered to the generator. | Executes `save_checklist` only when the reply is that object, optionally inside one markdown fence, and the object matches the schema. Prose, a `<tool>` envelope, and truncated JSON stay text. |
| D validated  | The same JSON reply, then a second generation.                        | The second generation sees the document and the original JSON and may reply only `{"accept":true}` or `{"accept":false}`. Any other reply, including a rewritten checklist, is not executed.     |

Each policy runs twice. `required` asks for `amount` on every item and uses `""` when the document has no amount. `optional` tells the model to omit `amount` when the document has no amount. The wrapper does not add a missing amount and does not replace a value the model wrote.

A terminal stop is not an inference call. Generations in the tables below count model evaluations only.

## Setup

The engine, wrapper, sampling, context, machine, and checksums are the setup in [RESULTS.md](RESULTS.md). Two differences are specific to this comparison:

- Every policy generates at most 1024 tokens. The earlier agent runs used 512. Policy A here is a new paired baseline, not a replay of the architecture A rows.
- One process runs every policy for one model, then the next model starts. Peak `VmHWM` is the model load for that process. It is not a per-policy difference.

| Model | First process | Repeat process |
| ----- | ------------: | -------------: |
| 0.6B  |       1.46 GB |        1.49 GB |
| 1.7B  |       2.92 GB |        2.82 GB |
| 4B    |       5.84 GB |        5.81 GB |

The repeat process for 0.6B and 1.7B ran policy C only. The 4B repeat ran A and C. Temperature 0 and seed 1 were stable for the 4B strict fixtures and moved a few 0.6B fixtures.

## Scoring

Strict F1 is the scorer from [RESULTS.md](RESULTS.md). An item matches only when person, action, deadline, and amount all match. A longer action can contain the expected action. `August 1` does not match `August 10`. A shorter fragment does not match. `COMPLETED` is not success.

Core-complete means every expected item has a matching person, action, and deadline on the scored save. Extra items do not remove that mark. An empty document is core-complete only when the save has no items.

Amount classes are counted on the final save and are not a second scorer:

| Class    | Meaning                                                                                            |
| -------- | -------------------------------------------------------------------------------------------------- |
| absent   | The document has no amount and the model wrote a blank string.                                     |
| omitted  | The document has no amount and the model left the field out. Strict F1 can still be 1.             |
| invented | The document has no amount and the model wrote a non-blank value, including `"1"`. Strict F1 is 0. |
| present  | The document has an amount and the model matched it.                                               |
| wrong    | The document has an amount and the model missed it, including by omitting the field.               |

Schema-adjusted rows are the `optional` runs scored with the same strict and core rules. They are not a repaired score.

## Results

Strict and core counts are final persisted saves, out of 12. Best strict is the highest intermediate save. For B, C, and D the application stops after one successful commit, so first, best, and final are the same save.

### Qwen3-0.6B

| Policy | Schema   | Strict | Core | Generations | Seconds | Invented | Omitted | Wrong |
| ------ | -------- | -----: | ---: | ----------: | ------: | -------: | ------: | ----: |
| A      | required |      0 |    0 |          12 |      30 |        0 |       0 |     0 |
| A      | optional |      0 |    0 |          12 |      17 |        0 |       0 |     0 |
| B      | required |      1 |    1 |          12 |      32 |        0 |       0 |     0 |
| B      | optional |      0 |    0 |          12 |      14 |        0 |       0 |     0 |
| C      | required |      4 |    5 |          12 |      23 |        0 |       0 |     0 |
| C      | optional |      6 |    8 |          12 |      22 |        0 |      15 |     1 |
| D      | required |      3 |    5 |          23 |      28 |        0 |       0 |     0 |
| D      | optional |      4 |    5 |          22 |      27 |        0 |       9 |     0 |

Policy A saved nothing. The replies were `<tools>`, `<checklist>`, or bullet text. Those strings were not executed. Policy B produced four native commits on the required schema and one strict save (`ten-ops`, with the action field holding the whole source sentence). The optional schema produced no native commit.

Policy C executed a schema-valid object on all 12 required runs and all 12 optional runs. Optional strict fixtures were `launch-brief`, `empty-standup`, `lobby-note`, `five-review`, `one-form`, and `wiki-undated`. The repeat was 4/12 required and 5/12 optional. Required swapped `five-review` for `unnamed-receipt`. Optional lost `five-review`. Both repeats stayed above policy A.

### Qwen3-1.7B

| Policy | Schema   | First strict | Best strict | Final strict | Final core | Overwrites | Unnecessary | Generations | Seconds | Invented | Omitted |
| ------ | -------- | -----------: | ----------: | -----------: | ---------: | ---------: | ----------: | ----------: | ------: | -------: | ------: |
| A      | required |            2 |           3 |            2 |          4 |          2 |          27 |          39 |     159 |        3 |       0 |
| A      | optional |            5 |           6 |            4 |          5 |          4 |          27 |          39 |     174 |        0 |       0 |
| B      | required |            2 |           2 |            2 |          5 |          0 |           0 |          12 |      56 |       11 |       0 |
| B      | optional |            2 |           2 |            2 |          5 |          0 |           0 |          12 |      63 |       10 |       0 |
| C      | required |            4 |           4 |            4 |          4 |          0 |           0 |          12 |      37 |        0 |       0 |
| C      | optional |            3 |           3 |            3 |          4 |          0 |           0 |          12 |      33 |        0 |       3 |
| D      | required |            4 |           4 |            4 |          4 |          0 |           0 |          23 |      49 |        0 |       0 |
| D      | optional |            2 |           2 |            2 |          2 |          0 |           0 |          21 |      47 |        0 |       3 |

Policy A called the tool, then kept calling it. `unnamed-receipt` on the required schema was strict on the first save and 0 on the next two. `five-review` and `one-form` on the optional schema did the same. Both `unnamed-receipt` runs then ended `FAILED` with `Tool call limit reached.` The last persisted save is the one in the final column. `rent-note` moved the other way: the first save was wrong and a later empty save was strict.

Policy B kept the first commit, so those three overwrites did not happen. The first commit was also worse than policy A's best save: 11 and 10 invented amounts, final strict 2/12 on both schemas. Best core for policy A was 7/12. Final core for policy C was 4/12.

Policy C required final strict was 4/12 (`launch-brief`, `rent-note`, `empty-standup`, `five-review`) in both processes. Optional was the same three fixtures in both processes, `launch-brief`, `rent-note`, and `empty-standup`. Those three omissions on `launch-brief` are blank source fields. `unnamed-receipt` omitted the real `86` and added a second item, so that amount is `wrong` and the strict score is 0. The second process's optional core count was 3/12 rather than 4/12. Policy D required rejected four additional outputs and still finished on those same four strict fixtures. It did not add a strict fixture.

### Qwen3-4B

| Policy | Schema   | Strict | Core | Unnecessary | Generations | Seconds | Invented | Omitted | Wrong |
| ------ | -------- | -----: | ---: | ----------: | ----------: | ------: | -------: | ------: | ----: |
| A      | required |      3 |   10 |          12 |          24 |     240 |       24 |       0 |     0 |
| A      | optional |      5 |    9 |          12 |          24 |     226 |       11 |       0 |     0 |
| B      | required |      4 |   10 |           0 |          12 |     148 |       23 |       0 |     0 |
| B      | optional |      5 |    8 |           0 |          12 |     151 |       12 |       0 |     0 |
| C      | required |      6 |   10 |           0 |          12 |     115 |        1 |       0 |     0 |
| C      | optional |      6 |   10 |           0 |          12 |     115 |        0 |      24 |     2 |
| D      | required |      6 |   10 |           0 |          24 |     142 |        2 |       0 |     0 |
| D      | optional |      6 |   10 |           0 |          24 |     140 |        0 |      24 |     2 |

The second process repeated A and C. Strict fixtures matched the first process.

Policy A required saved once per fixture and then spent a second generation deciding to stop. It did not overwrite a strict save in this pair of processes. It did write `amount` `"1"` when the document had no amount. On `launch-brief` the three actions and deadlines were right and every amount was `"1"`, so the save was core-complete and not strict. The optional schema made that same fixture strict and cut invented amount items from 24 to 11. Final strict moved from 3/12 to 5/12. Final core moved from 10/12 to 9/12.

Policy B removed the extra generation. Required final strict was 4/12, with 23 invented amount items still stored. On `one-form` the native call saved `amount` `"1"`. The structured call for the same fixture saved `amount` `""` and was strict.

Policy C required strict fixtures were `empty-standup`, `five-review`, `ten-ops`, `one-form`, `unnamed-receipt`, and `buried-plan`. Optional strict fixtures were `launch-brief`, `empty-standup`, `five-review`, `ten-ops`, `one-form`, and `buried-plan`. Optional omission matched the blank amounts. It also dropped two amounts the document does state: `unnamed-receipt` (`86`) and `vendor-invoice` (`4250`). Those two are `wrong`, and the strict score stays 0. The required-schema `unnamed-receipt` save included `"$86"` and was strict.

Policy D matched policy C's strict and core counts and used a second generation to do it. One required output was rejected. No additional fixture became strict.

## Recovery

Policy C and policy B were interrupted on 4B, required schema, `one-form`. `SIGKILL` is the interruption. Resume uses the same SQLite file and the same run id. The journal hashes are in the resume JSON files.

| Case                        | Before resume                                             | After resume                                                                 |
| --------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------- |
| C, kill on `tool-requested` | `model-0` completed, `tool-0-0` running, no save          | Same `model-0` hash, one completed tool step, strict save, 0 generations     |
| C, kill on `tool-committed` | `tool-0-0` completed at `1796657300505`, hash `c26d09fe…` | Same tool timestamp and hash, a new stop step, 0 generations, no second save |
| B, kill on `tool-requested` | `model-0` completed, tool running                         | Same `model-0` hash, one save, `amount` `"1"` left as written, 0 generations |
| B, kill on `tool-committed` | tool completed at `1796657336429`, hash `d5051af6…`       | Same tool timestamp and hash, 0 generations, no second save                  |

The run does not reach its terminal stop until the successful tool result is committed. A kill before the handler leaves the tool step running, and resume executes that committed model decision once. A kill after the commit leaves the tool row unchanged, and resume does not generate a replacement checklist.

The scripted harness checks the same two cuts without a model. Those tests are in `tests/capability-bench/extraction.test.ts`.

## Reading

On this fixture set, asking the model for one JSON object and executing it only when that object is the whole reply raised final strict accuracy over the autonomous loop: 0.6B optional 6/12 then 5/12 against 0/12, 1.7B required 4/12 against a final 2/12, and 4B 6/12 against 3/12 required and 5/12 optional. The 4B core count stayed 10/12. The second 4B process hit the same fixtures.

Stopping at the first committed save removed the 1.7B overwrites and the extra generation the 4B used to decide it was finished. The first native commit was often the checklist with invented amounts. The terminal policy stored that checklist.

A second accept/reject generation did not add a strict fixture at 4B or 1.7B. At 0.6B it accepted fewer of the structured saves.

Making `amount` optional distinguished a blank source from an invented `"1"` on the 4B autonomous `launch-brief`. The same optional instruction omitted real amounts on `unnamed-receipt` and `vendor-invoice`. Those misses stay strict failures.

No native tool call in this matrix failed schema validation. The 0.6B autonomous text envelopes were not promoted into calls. No run used a phone, a GPU, or a cloud model.
