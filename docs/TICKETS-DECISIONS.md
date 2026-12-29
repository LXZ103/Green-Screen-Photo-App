# Tickets: what was decided without asking

Written on 2026-12-28, after the night the tickets app was built. The owner answered twenty questions before the build
(they are in `PROJECT-STATE.md`). Everything below was **not** covered by those answers: it is what was chosen along the way.
Each line can be changed; tell whoever works on this next which ones are wrong.

## Selling

- **An order is for one way of visiting**: a timed entry, or a day ticket, or an open ticket. Not a mix in one order.
- **Each way has its own limit.** Timed entry has a limit per entry time, day tickets a limit per day, open tickets a limit
  for the whole run. They do not share places.
- **A family ticket takes four places** (each ticket type says how many people it admits).
- **A ticket type can come with extras of its run**, one of each per ticket, inside its price. Tickets already sold keep what
  they came with, whatever is changed later.
- **Every example show has a VIP ticket**: straight to the front of the line, plus one photo at the photo booth. It costs a
  little more than the show's flex, day or adult ticket and its smallest photo package together. The front of the line is a
  promise staff keep: the door screen says "vip" when the ticket is scanned, nothing more.
- **Online, an entry time stops selling when it starts. At the venue it sells until it ends**, at the box office and at a
  kiosk alike, because the guest is already standing there.
- **Places are held for ten minutes** while someone pays, then go back on sale.
- **Booking fee and tax are set per run.** The fee is per ticket. Tax is either added on top (as in the United States) or
  already inside the price (as in Europe), with its own label and rate per venue.
- **Money follows each currency's own rules**: two decimals for dollars and euros, none for yen.
- **One promo code per order.** A code takes a percentage or a fixed amount off, can have a start and end date and a limit
  on how often it is used.
- **Guests need a name and an email to buy online.** At the box office both are optional. At a kiosk the email is optional
  and there is no name.
- **60 orders per internet address every ten minutes** is the limit, so a venue's shared wifi is not locked out.

## Gift vouchers, groups, partners

- **Gift vouchers never expire**, can be spent a part at a time, and only in the currency they were bought in.
- **A group or school booking** starts as a request. Staff answer with a price per person; once accepted it is booked on the
  cheapest single ticket at that agreed price.
- **Partner sellers' tickets are imported as a list.** They take places like any other ticket and scan at the door, but no
  money for them passes through this system.

## Changing and refunding

- **Guests can move their own booking** until the run's cut-off (24 hours before in the examples), and only to a date or
  time that costs the same or less. If it costs less they get no money back. Staff can move any booking anywhere.
- **Refunds are for managers and owners.** A company setting lets the box office refund too. A refund can be whole or part.
- **A refund goes back to gift vouchers first**, then the way the rest was paid.
- **A refunded ticket stops working at the door**, and the photo it came with stops working at the booth, unless that photo
  was already taken.
- **Nothing in the back office is ever deleted.** Exhibitions, ticket types, codes, staff and devices are switched off instead,
  so old orders still make sense.

## Tickets and the door

- **A ticket is a web page with a QR code**, not a PDF or a wallet pass. It prints cleanly. The code holds a link to the page.
- **Each ticket lets one person or party in once.**
- **Early, or on the wrong day, the door asks** rather than refuses: let in anyway, or turn away. Already used, refunded and
  "not ours" are refused.
- **Door staff can undo a scan for ten minutes.**
- **The camera works in any browser.** Where the browser cannot read QR codes itself (an iPad), a small reader inside the
  page does it.

## The box office

- **Cash and card-machine payments are written down, nothing more.** The system does not talk to a card machine.
- **Tickets show on the screen and are emailed** when staff typed an address.
- **Day totals count money on the day it changed hands** and tickets on the day the order was paid for.

## The kiosk

- **A kiosk sells today's tickets for one exhibition only.** It is set up once by a manager on the screen itself.
- **It only sells in practice mode**, until a card reader is connected.
- **Switched off in the back office, it shows "closed" within about half a minute**, and at once if a guest is in the middle of buying.

## Staff and safety

- **Four roles**: door, box office, manager, owner. Each can do what the ones before it can.
- **Only wrong sign-in tries count** towards the limit: 8 per internet address and 12 per account every quarter of an hour.
- **Passwords have at least ten characters.** A sign-in lasts 14 days.
- **With practice mode off and no payment company, the store and the kiosks take no payment at all.**
- **The example password in `.env.example` only works on the computer the server runs on.** While any account has it, the
  server does not answer other devices.
- **A device key that has been switched off is refused everywhere**, including the pages guests use.
- **Everything staff or devices change is written to the activity log**, with who did it.

## Languages

- **Guests get English and Spanish.** The Spanish was written by Claude and not checked by a native speaker.
- **The language comes from the guest's browser**; a choice made on the page is remembered. Emails go out in the order's language.
- **Staff screens and the back office are in English only.**

## The photo booth and the home screen

- **Booths that are already installed start on the home screen** after this update. A setting starts them on the photo booth.
- **With "start on: photo booth", that computer has no way to open the tickets window.**
- **A self-serve photo booth never shows the home screen** and has no ticket action.
- **The tickets window only opens the tickets site that is set in the booth's settings**, nothing else.
- **A booth key belongs to one tickets site.**
- **Looking a ticket up fills in the guest's email for sending photos; staff still tick the consent box themselves.**
- **A prepaid photo is not counted as a sale in the booth's day totals.**
- **Deleting a prepaid photo does not give the package back.** "Undo" does.

## The examples

- **24 exhibitions have a page.** The 25th set of backdrops, "general", belongs to no exhibition.
- **Venues, addresses, dates, opening hours and prices are invented**, spread over several countries and currencies, and marked
  as examples on every page.
- **Three weeks of invented sales** ("Example Guest 12") are loaded so that reports and the door have something to show.
- **The store's home page puts the first exhibition at the top.**

## The practice copy online

- **It is unlisted, not locked.** Anyone who has the address can open the store; the staff screens need a sign-in.
- **Search engines are told to stay away.**
- **The project's own guessable address answers "nothing here".**
- **The address is not written anywhere in this repository**, because the repository is public.
