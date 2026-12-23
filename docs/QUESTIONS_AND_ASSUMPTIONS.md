# Questions and assumptions

| Question for the council | Prototype assumption |
|---|---|
| Which fields must be present before approval? | Require supplier, invoice number, invoice date, currency, total, subtotal and complete line items. Confirm exceptions for utility bills and credits. |
| What defines a duplicate? | Flag identical files and normalized supplier/number matches. Block a second approved match. Ask whether numbers may recur across fiscal years. |
| Who can approve and what evidence is needed? | A clerk checks each source and explicitly approves. Names are self-reported in this local prototype. |
| How are taxes, discounts and rounding handled? | Check subtotal plus tax minus discount with a 0.01 tolerance. Missing tax and discount are treated as zero. Confirm inclusive taxes and special cases. |
| Which date formats and currencies are used? | Normalize unambiguous dates; require correction for ambiguous dates. Preserve original currencies and amounts. |
| Is currency conversion required? | No conversion in the prototype. If needed, obtain approved rates, dates and rounding rules first. |
| What are the retention and privacy rules? | Local files and MongoDB for synthetic or permitted test data. Production needs authenticated access, retention and secure storage. |
| What payment system format is needed? | Export approved CSV/JSON. Confirm the actual ERP schema before integration. |
| Which languages, file sizes and scan qualities are common? | PDF and common image formats within configured limits. Test representative documents with the council. |

These are proposed assumptions. No council responses have been confirmed.
