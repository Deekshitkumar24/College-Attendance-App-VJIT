# OPEN_QUESTIONS.md

Questions requiring owner confirmation or institutional policy input (`Master Build Prompt v2` Part M.4).

> **Answer integrity rule:** The **Proposed Default** column is not an owner answer. Every question retains status `OPEN` until the owner provides an explicit answer in chat, which is then quoted verbatim in **Owner Answer**.

| ID | Question | Blocks / Needed By | Proposed Default (if any) | Status | Owner Answer |
|---|---|---|---|---|---|
| **Q-01** | Is "fourth night / first night" the 1 to 15 and 16 to month-end halves (`D-26`)? | M7 (views/charts) / M2 | `D-26`: 1 to 15 and 16 to month-end (`ADDENDUM_01.md` §4) | OPEN | — |
| **Q-02** | Who enters the Principal's and HOD's addresses: the Main Admin, or each HOD for their own department? | M8 (and M1 recipient settings role checks) | Main Admin manages Principal & institution-wide addresses + HOD addresses; each HOD may edit their own department's HOD addresses (`ADDENDUM_01.md` RCP-01) | OPEN | — |
| **Q-03** | Do you want the common report mailbox to receive full names and roll numbers (`D-28`), or counts only? | M8 (before M8 build) | `D-28`: same content as Principal's email (includes absentee table with roll numbers and names, no parent contact) | OPEN | — |
| **Q-04** | Is "bunk ratio" acceptable as a label, or should the label stay neutral (`D-30`)? | M6 / M7 | `D-30` / `D-21`: Neutral label `"Period transition ratio"` / `"Period transition: review needed"` (never `"bunk"`) | OPEN | — |
| **Q-05** | What does "auto-generated response" mean? (`G-05`.) | **Blocks `PLAN-M5` (M5 planning cannot start until answered)** | `G-05`: Automatic receipts, absentee emails, and generated reports | OPEN | — |
| **Q-06** | Is automatic faculty assignment from the timetable what you mean by "auto-assign" (`D-31`)? | M4 | `D-31`: At publish, each session is assigned to the faculty named in its timetable slot; no other automatic assignment | OPEN | — |
| **Q-07** | Which malware scanner, if any, may be installed on Windows for uploads (or should that step wait)? | M3 (upload scanning) & M6 (leave attachments) | Implement scanning port/interface; mark malware scanning `BLOCKED` until scanner is chosen | OPEN | — |
| **Q-08** | Should year-end promotion be in release 1 (`G-07`)? | M9 (or earlier if requested) | `G-07`: Transfers in M2; year-end promotion in M9 unless requested earlier | OPEN | — |
| **Q-09** | Institution timezone, holiday list source, and the department structure. | M2 (before M2 build) | `Asia/Kolkata` timezone (only if confirmed), Mon–Sat, 8 periods, synthetic 6-dept seed for dev | OPEN | — |
| **Q-10** | Email sending domain and provider, for M8. | M1 planning (SPF/DKIM/DMARC) & M8 live email | Local Mailpit (`localhost:1025`) in dev; awaiting IT domain/credentials for staging/prod | OPEN | — |

