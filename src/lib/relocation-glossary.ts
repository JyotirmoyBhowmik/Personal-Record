/**
 * Plain-language India relocation glossary (~Grade 8 reading level).
 * Non-sensitive generic reference text — safe for offline playbook reading.
 */

export interface RelocationGlossaryTerm {
  id: string;
  term: string;
  fullName: string;
  plainMeaning: string;
  whyItMatters: string;
  /** Case-insensitive phrases matched in guidance text for interactive tooltips. */
  matchTerms: string[];
}

export const RELOCATION_GLOSSARY_TERMS: readonly RelocationGlossaryTerm[] = [
  {
    id: 'ff',
    term: 'F&F',
    fullName: 'Full and Final Settlement',
    plainMeaning:
      'The last payout statement you get after leaving a job. It adds up your remaining salary, unused leave cash, bonus, and gratuity, then subtracts any notice recovery or tax.',
    whyItMatters:
      'Errors in F&F are hard to fix months later. Always check every line against your offer letter and payslips.',
    matchTerms: ['F&F', 'Full and Final', 'full & final'],
  },
  {
    id: 'uan',
    term: 'UAN',
    fullName: 'Universal Account Number (EPF)',
    plainMeaning:
      'Your lifelong 12-digit Provident Fund number issued by EPFO. Every employer creates a new PF member ID under the same UAN.',
    whyItMatters:
      'Giving your existing UAN to a new employer keeps all your retirement savings under one roof so you do not lose tax-free continuity.',
    matchTerms: ['UAN'],
  },
  {
    id: 'form-13',
    term: 'Form 13',
    fullName: 'EPF Online Transfer Form (Form 13)',
    plainMeaning:
      'The online request on the EPFO Member Portal that moves your PF balance and service history from your old employer member ID to your new employer member ID.',
    whyItMatters:
      'Without a Form 13 transfer, your old PF account stops earning tax-free interest after 3 years of no contributions and may affect 5-year continuous service tax rules.',
    matchTerms: ['Form 13'],
  },
  {
    id: 'lwd',
    term: 'LWD',
    fullName: 'Last Working Day',
    plainMeaning:
      'The final calendar day you are actively on your old employer’s payroll and expected to work or hand over assets.',
    whyItMatters:
      'Your relieving letter, F&F pay calculation, and PF Date of Exit all depend on this exact date matching across records.',
    matchTerms: ['LWD', 'Last Working Day'],
  },
  {
    id: 'notice-buyout',
    term: 'notice buyout',
    fullName: 'Notice Period Buyout / Recovery',
    plainMeaning:
      'Paying your old employer for the days of your notice period that you do not serve, so you can leave earlier.',
    whyItMatters:
      'Check whether buyout is calculated on Basic pay or Gross pay, whether GST applies, and whether your new employer will reimburse it (and how tax applies).',
    matchTerms: ['notice buyout', 'notice period buyout', 'buyout'],
  },
  {
    id: 'lock-in',
    term: 'lock-in',
    fullName: 'Lease Lock-in Period',
    plainMeaning:
      'A fixed number of months at the start of a rental agreement (often 6 months) during which neither you nor the landlord can cancel the lease without paying a penalty.',
    whyItMatters:
      'If your plans change inside the lock-in period, you may have to pay rent for the remaining lock-in months or forfeit part of your security deposit.',
    matchTerms: ['lock-in', 'lock in period'],
  },
  {
    id: 'security-deposit',
    term: 'security deposit',
    fullName: 'Refundable Rental Security Deposit',
    plainMeaning:
      'Upfront money you give the landlord before moving in (commonly 2 to 10 months of rent depending on the city) to cover unpaid bills or damage.',
    whyItMatters:
      'Write the exact refund deadline (for example, within 15 or 30 days of handing back keys) and painting deduction rules clearly in the lease.',
    matchTerms: ['security deposit'],
  },
  {
    id: 'stamp-duty',
    term: 'stamp duty',
    fullName: 'State Stamp Duty & Registration Fee',
    plainMeaning:
      'A state government tax paid to make a rental agreement or property document legally valid. Leases of 12 months or more also require registration.',
    whyItMatters:
      'An improperly stamped or unregistered long lease may not be accepted as address proof or hold up in a deposit dispute.',
    matchTerms: ['stamp duty'],
  },
  {
    id: 'noc',
    term: 'NOC',
    fullName: 'No Objection Certificate',
    plainMeaning:
      'A written letter confirming no dues or objections exist — used by housing societies (move-in/move-out), landlords (address proof), and RTOs (moving a vehicle to another state).',
    whyItMatters:
      'Security gates will not allow mover trucks without a society NOC, and you cannot re-register a vehicle in another state without an origin RTO NOC (Form 28).',
    matchTerms: ['NOC', 'No Objection Certificate'],
  },
  {
    id: 'consignment-note',
    term: 'consignment note',
    fullName: 'Consignment Note / Lorry Receipt (LR / Bilty)',
    plainMeaning:
      'The official transport receipt issued by the mover when your household goods or vehicle are loaded onto the truck, listing box count, declared value, origin, and destination.',
    whyItMatters:
      'You need the original consignment note to prove handover, claim transit insurance if items break, and submit employer relocation reimbursement claims.',
    matchTerms: ['consignment note', 'Lorry Receipt', 'LR'],
  },
  {
    id: 'transit-insurance',
    term: 'transit insurance',
    fullName: 'Goods-in-Transit Insurance',
    plainMeaning:
      'Insurance covering your household items or vehicle while they travel between cities. Comprehensive ("all-risk") covers handling damage and theft, while basic ("transit-only") covers only major road accidents.',
    whyItMatters:
      'Without an itemised policy certificate in your name, movers rarely pay more than a tiny fraction of the cost if a TV, fridge, or laptop is damaged.',
    matchTerms: ['transit insurance'],
  },
  {
    id: 'probation',
    term: 'probation',
    fullName: 'New-Job Probation Period',
    plainMeaning:
      'The initial trial period at a new employer (usually 3 to 6 months) where notice periods are shorter and some leave or benefit rules may differ.',
    whyItMatters:
      'Confirm whether health insurance starts on Day 1 or after probation, and check if your relocation clawback still applies if you leave during probation.',
    matchTerms: ['probation'],
  },
  {
    id: 'ctc',
    term: 'CTC',
    fullName: 'Cost to Company',
    plainMeaning:
      'The total yearly amount a company spends on your role — including fixed salary, employer PF, gratuity, insurance, and variable bonus. It is NOT your monthly in-hand pay.',
    whyItMatters:
      'Two offers with the same CTC can have very different monthly bank take-home pay depending on Basic, HRA, variable pay, and tax deductions.',
    matchTerms: ['CTC'],
  },
] as const;

export const RELOCATION_GLOSSARY_BY_ID: Readonly<Record<string, RelocationGlossaryTerm>> =
  Object.fromEntries(RELOCATION_GLOSSARY_TERMS.map((item) => [item.id, item]));
