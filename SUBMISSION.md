# AI Invoice Processing System

## Problem

Council accounts staff need to extract supplier invoice data, spot duplicates and arithmetic errors, and review the source before approving a record.

## Design

The React interface calls a FastAPI backend. Qwen extracts fields from rendered pages; deterministic Python checks validate the numbers and dates. MongoDB stores records, source references and review history. Clerks approve individual invoices after comparison with the original. The application does not transfer money.

## Questions and assumptions

See [Questions and assumptions](docs/QUESTIONS_AND_ASSUMPTIONS.md). No council answers were supplied, so prototype decisions are assumptions pending confirmation.

## AI usage and verification

A local vision-language model supplies candidate fields. The model can omit or misread values. The clerk must check the document, and deterministic validation cannot establish whether a supplier or invoice is genuine. See [verification log](docs/VERIFICATION_LOG.md) for reported examples and current test limitations.

## Setup

Follow [README](README.md). A public deployment or screen recording remains necessary for the challenge submission.
