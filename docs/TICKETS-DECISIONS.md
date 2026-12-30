# Tickets: what was decided without asking

Written on 2026-12-28, after the night the tickets app was built, and brought up to date on 2026-12-29 after a review of the
whole app. The owner answered twenty questions before the build (they are in `PROJECT-STATE.md`). Everything below was **not**
covered by those answers: it is what was chosen along the way. Each line can be changed; tell whoever works on this next which
ones are wrong. Lines marked *(review)* came with the review. The part "Marketing, next to Fever" was added on 2026-12-29, before
it was built: it says what was chosen for it, and why.

## Selling

- **An order is for one way of visiting**: a timed entry, or a day ticket, or an open ticket. Not a mix in one order.
- **Each way has its own limit.** Timed entry has a limit per entry time, day tickets a limit per day, open tickets a limit
  for the whole run. They do not share places.
- **A family ticket takes four places** (each ticket type says how many people it admits).
- **One order, online or at a kiosk, is for up to 20 people** *(review)*. Bigger parties are pointed to a group visit or the box
  office.
- **A ticket type can come with extras of its run**, one of each per ticket, inside its price. Tickets already sold keep what
  they came with, whatever is changed later.
- **Every example show has a VIP ticket**: straight to the front of the line, plus one photo at the photo booth. It costs a
  little more than the show's flex, day or adult ticket and its smallest photo package together. The front of the line is a
  promise staff keep: the door screen says "vip" when the ticket is scanned, nothing more.
- **Online, an entry time stops selling when it starts. At the venue it sells until it ends**, at the box office and at a
  kiosk alike, because the guest is already standing there.
- **Day tickets sell until the last entry; at the box office until the doors close** *(review)*. Open tickets stop the same way on
  the run's last open day.
- **Places are held for ten minutes** while someone pays, then go back on sale. The time left is counted by the server's clock.
- **Paying after the ten minutes follows the rules of a new order** *(review)*: refused on a closed day, while sales are paused,
  when the time has passed or when the places are gone. After 24 hours the order has to be started again.
- **When a price changed after the guest saw the total, the new total is shown first** *(review)*. No places are taken until the
  guest goes on from there.
- **The booking fee is set per run**, per ticket, and charged online and at kiosks only, never at the box office.
- **Tax, currency and language are set per venue.** Tax is either added on top (as in the United States) or already inside the
  price (as in Europe), with its own label and rate.
- **Money follows each currency's own rules**: two decimals for dollars and euros, none for yen. Prices are written short
  ($48.90); the currency's letters only appear where several currencies stand together.
- **One promo code per order.** A code takes a percentage or a fixed amount off, can have a start and end date and a limit
  on how often it is used. Its last day goes by when the order was started, its number of uses by when the order is paid. A code
  for a fixed amount only works in its own currency *(review)*.
- **Guests need a name and an email to buy online.** At the box office both are optional. At a kiosk the email is optional
  and there is no name.

## One page per show

- **A show has one page, and the guest chooses the city on it.** Nothing is chosen for them, so nobody buys for the wrong city by
  accident. A city keeps its own address, so every link and printed code works on.
- **Tickets are only sold for a city that is on sale.** One that is coming takes email addresses for its waiting list. One where the
  sale was stopped says so, also to a guest who has had the page open since before.
- **Whoever ordered before a sale was stopped can still pay while their places are held** (ten minutes), and not after that.
- **Group requests and gift vouchers follow the same rule** as tickets. A gift voucher counts in every city with its currency, so the
  page with all vouchers shows a show once for each currency.
- **A stopped sale is "not on sale right now"**, not "coming soon", until staff announce that city again. An exhibition cannot be
  switched off while guests see one of its cities as coming soon.
- **A city never has the address of a show**, its own or another one's: it would hide that show's page.
- **Wherever an order, a kiosk or a waiting list is named, its city stands beside the show**: in emails to guests, in the staff's
  lists and on what the box office prints. A gift voucher is for no city, so there none is named.
- **"From" prices of several cities are only compared when they have one currency.**
- **Before a city is chosen, the strictest rule of all of them counts** for what we remember and for ad trackers.

## Keeping the store fair *(review)*

These are counted per internet address. A venue's guest wifi is one address for everybody in the queue, so 25 families can buy
within ten minutes. The box office and the kiosks are not held to the first two.

- **At most half the places of one entry time can wait unpaid** from one address, and always at least 20.
- **A buyer can have three unpaid orders** for one exhibition. A fourth gives up the oldest one.
- **In ten minutes**: 60 orders, 120 payments, 900 price checks, 60 moves and 60 "find my tickets" per address. After 30 wrong
  gift voucher codes an address has to wait; right ones are not counted.
- **Emails to at most ten different people a day** per address. An email limit never stops a sale, a move or a group request: the
  email is kept in the back office instead.
- **The internet address behind an unpaid order is only kept scrambled**, and wiped when the order is paid, cancelled or has run
  out.

## Gift vouchers, groups, partners

- **Gift vouchers never expire**, can be spent a part at a time, and only in the currency they were bought in.
- **Of a voucher's price only what is still on it can go back**, and never onto a voucher that is switched off *(review)*.
- **A group or school booking** starts as a request. Staff answer with a price per person; once accepted it is booked on the
  cheapest single ticket at that agreed price.
- **Partner sellers' tickets are imported as a list.** They take places like any other ticket and scan at the door, but no
  money for them passes through this system.

## Changing and refunding

- **Guests can move their own booking** until the run's cut-off (24 hours before in the examples), and only to a date or
  time that costs the same or less. If it costs less they get no money back. Staff can move any booking anywhere.
- **Refunds are for managers and owners.** A company setting lets the box office refund too. A refund can be whole or part.
- **A refund goes back to gift vouchers first**, then the way the rest was paid.
- **A sale or refund that is sent twice happens once** *(review)*, for example after a bad connection. When staff changed something
  in between, the second one is refused and they are told to look at the first.
- **A refunded ticket stops working at the door**, and the photo it came with stops working at the booth, unless that photo
  was already taken.
- **Nothing in the back office is ever deleted.** Exhibitions, ticket types, codes, staff and devices are switched off instead,
  so old orders still make sense.

## Tickets and the door

- **A ticket is a web page with a QR code**, not a PDF or a wallet pass. It prints cleanly. The code holds a link to the page.
- **Each ticket lets one person or party in once.**
- **Early, or on the wrong day, the door asks** rather than refuses: let in anyway, or turn away. Until somebody answers, the next
  scan waits. Already used, refunded and "not ours" are refused, and an order's own code is answered with "the order, not a ticket".
- **Door staff can undo a scan for ten minutes**, managers at any time. When the booking was moved in between, the ticket goes to
  the booking's new time if there is room *(review)*.
- **The camera works in any browser.** Where the browser cannot read QR codes itself (an iPad), a small reader inside the
  page does it.

## The box office

- **Cash and card-machine payments are written down, nothing more.** The system does not talk to a card machine.
- **Tickets show on the screen and are emailed** when staff typed an address.
- **Day totals count money on the day it changed hands** and tickets on the day the order was paid for.
- **Reports count free orders and their people**, but no money for them, and say so *(review)*.

## The kiosk

- **A kiosk sells today's tickets for one exhibition only.** It is set up once by a manager on the screen itself.
- **It only sells in practice mode**, until a card reader is connected.
- **Switched off in the back office, it shows "closed" within about half a minute**, and at once if a guest is in the middle of
  buying.
- **A kiosk screen that breaks says so and starts again by itself after ten seconds** *(review)*.

## Staff and safety

- **Four roles**: door, box office, manager, owner. Each can do what the ones before it can.
- **Only wrong sign-in tries count** towards the limits, every quarter of an hour: 8 per internet address, and 12 at one account,
  after which each address gets three more. 200 wrong tries at one account within an hour make everybody wait 15 minutes, its
  owner included *(review)*.
- **Passwords have at least ten characters**, the first owner's too. A sign-in lasts 14 days.
- **With practice mode off and no payment company, the store and the kiosks refuse whatever costs something**, before any places
  are kept. What costs nothing goes through *(review)*.
- **The example password in `.env.example` only works on the computer the server runs on.** While any account has it, the
  server does not answer other devices.
- **A device key that has been switched off is refused everywhere**, including the pages guests use.
- **Everything staff or devices change is written to the activity log**, with who did it. Ordinary scans are in the door's own log
  instead; only "let in anyway" and "undo" are in both. Guests' addresses and the notes about them are not in it:
  those stand on the order.

## Practice and going live *(review)*

- **What was sold in practice mode is worth nothing once the mode is off.** Its tickets let nobody in, its vouchers and photo
  packages cannot be used, it gives back its places and leaves the reports. The pages, the door and the booth say why. Nothing is
  deleted.
- **Refunding such an order pays back nothing** and only cancels its tickets.
- **Going live takes two starts**: the new version once with practice mode still on, and only then off (`ticketing/README.md`,
  "Before taking real money", step 8).

## Emails *(review)*

- **A refused email is tried again** after 30 seconds, 5 minutes, 30 minutes and 2 hours, then given up. The back office shows the
  reason and the next try, and staff can send it at once.
- **Pages only say that an email was sent when it was, and only promise one where emails really go out.** Otherwise they say that
  everything is on the page and to keep its link, or, in practice mode, that what a guest would get is kept in the back office.
- **In practice mode a gift voucher for somebody else is never emailed**, only kept. Emails to the buyer do go out when a sending
  service is set up.

## Marketing, next to Fever

The owner asked for links that show which marketing sold which ticket, next to Fever, which goes on selling. These choices were
made for that.

**Links and where sales came from**

- **A link is a short address on our own site that counts and sends on.** It works without scripts, on paper too, and it keeps
  working when a show's address changes.
- **A link's words and its code never change, and a link is put away, never deleted**, because printed codes carry them.
- **Only an ad's mark goes along to the page a link opens.** Mail tools hang the reader's own address or number onto links; that
  stays behind and never reaches Fever.
- **The last marked link or ad within 30 days counts.** Fever counts the last click too, so both sellers judge alike. A visit typed
  by hand, or one from an ordinary website, does not take the place of a link.
- **A link's promo code gives it the sale when no link is known.** That works on every device and on paper.
- **Each order counts once**, under the first answer that is known, and **"we don't know" is never hidden**. "Came straight to us"
  is another answer than "we don't know".
- **Real sales and practice sales are never added together**, and neither are two currencies.
- **The report's money is what was taken, after refunds.** It is not what the company earns: tax and costs are still in it. At our
  own shop the booking fee is in it. At Fever its booking fee is not, but Fever also keeps a share of each ticket and does not tell
  us how much, so that share still is.
- **Where a buyer came from is on no page a guest can open**, in no email and not in the activity log.

**What a shared link looks like**

- **A link to a show carries its name, city, short line, dates and picture**, in the language of the city. When the show is in several
  cities and none was chosen, it names them all, in English unless all of them speak the same language.
- **Every other address says only the name of the shop.** An order's address is as good as the ticket, so its card names neither the
  show nor the buyer. A show that is still a secret looks like the shop too, also when somebody shares its address too early.
- **The programs that make such cards may read the shop's pages; search engines still may not.** They are not counted as visits, but a
  person who taps a link inside Instagram, LinkedIn or Telegram is.
- **An example says that it is one**, there as everywhere.

**Asking guests**

- **Visitors are asked before their link is remembered, in every country.** That is one rule that is safe everywhere. The owner can
  loosen it for shows in the United States, Australia and Mexico: there the link is then remembered until somebody says no, but
  never the ad's own mark. The switch is off at first; a lawyer should say yes to it.
- **A yes is remembered for 6 months, a no for 12.** A browser that asks not to be tracked counts as a no, whatever was answered.
- **Buyers may say how they heard of the show**, with one press, in the store, at the kiosk and at the box office. Nobody has to.
  The kiosk asks on its last screen, under the ticket codes: with all nine answers where there is room for them, otherwise with
  one button that opens them. The codes never get smaller for it. So it does not ask on a screen lower than 700 pixels, nor where
  the codes fill the screen: three or four tickets on a tablet of 800 by 1280, or more than four or five on one held sideways.

**Ad trackers**

- **None runs until the person who runs the site lets that company in, an owner has filled in the company's facts and the id, and
  the visitor says yes.** Never in practice mode, and never in a browser where staff are signed in: a script could read the back
  office there.
- **They run on three kinds of page only**: the front page, an exhibition's page and the page after paying. Never where guests type
  or pay, on an order, on a ticket, at the kiosk or on staff screens.
- **A sale is told once**, with its number, value and tickets, and nothing about the buyer.
- **Without a yes to ads the number of the ad click does not go to Google Analytics either.** Google would allow it.
- **No Google Tag Manager, and nothing is told to ad companies from our server.** Whoever can edit a tag manager could change the
  page where guests pay.

**News and waiting lists**

- **The news box is never ticked beforehand**, and a yes is kept with the exact words that stood next to it.
- **Buyers who tick it on their own device are on the list at once. For venues in Germany an email with a button comes first**,
  because the risk is mainly there, and for every order that costs nothing, because anybody could place one in a stranger's name.
- **When staff correct the address on an order, its yes to news goes along**, and the mistyped address is off the list. Where the
  button in the email had not been pressed yet, the right address gets that email.
- **A waiting list is told by a press, not by itself**: a show put on sale by mistake must not write to 200 people.
- **At most 60 of those emails go out in a day** (`EMAIL_BULK_A_DAY`), because the sending service's free plan sends 100 and tickets
  need the rest. When a list would take more than 14 days the button stays off and says why.
- **Newsletters are not sent from here.** The list is downloaded for the tool that sends them, with a second list of who has stopped.

**Fever's sales and the places both sell**

- **Fever's sales stand in tables of their own**, on a page of their own. Nothing here can refund, move or email them.
- **Names, email addresses and phone numbers of Fever's buyers are not kept.** No screen needs them. A file from Fever is read in the
  browser, and staff see what was understood before anything is saved.
- **A sale at Fever counts with the price of its tickets less discounts.** Where a booking was changed later, what was paid and paid
  back decides.
- **One number says how many places of a run Fever sells**, and that many are taken off everywhere here. The same number has to be
  typed in at Fever by hand, each time it changes: until Fever's next figures arrive nobody can see that the two differ.
- **Fever's figures never decide what we sell and never let anybody in at the door.** They are minutes to days old.

**Who sees it, and for how long it is kept**

- **There is no role for marketing people**: managers and owners see all of it. A manager can also refund, so give that account only
  to people you trust with it.
- **Deleted by itself**: a request for news that was never confirmed after 30 days, one that was stopped after 3 years, answers about
  privacy after 2 years, an ad's mark after 90 days, the address of somebody on a waiting list after a year.

**Left out for now**: asking people to wait for a sold-out day, places of their own for other partner sellers (their lists take
places as before), reading Excel files, comparing our totals with Fever's own summary, a page where guests see and delete everything
that is held about them (some countries ask for one), the extra lines that Argentina and Mexico may want in emails (a lawyer has to
say which), connections to newsletter tools, showing the shop inside other sites.

## Languages

- **Guests get English and Spanish.** The Spanish was written by Claude and not checked by a native speaker.
- **The language comes from the guest's browser**; a choice made on the page is remembered. Emails go out in the order's language.
- **Staff screens and the back office are in English only.**

## The photo booth and the home screen

- **Booths that are already installed start on the home screen** after this update. A setting starts them on the photo booth.
- **With "start on: photo booth", that computer has no way to open the tickets window.**
- **A self-serve photo booth never opens on the home screen**, and guests have no way to it. Staff reach it through admin.
- **The tickets window only opens the tickets site that is set in the booth's settings**, nothing else.
- **A booth key belongs to one tickets site.**
- **A ticket can be scanned without pressing K first** *(review)*. Because a hand scanner types like a keyboard, a letter key acts
  0.12 seconds after it was pressed, and letters that come faster than that count as a scan.
- **Looking a ticket up fills in the guest's email for sending photos; staff still tick the consent box themselves.**
- **A prepaid photo is not counted as a sale in the booth's day totals.**
- **Deleting a prepaid photo does not give the package back.** "Undo" does.

## The examples

- **24 exhibitions have a page.** The 25th set of backdrops, "general", belongs to no exhibition.
- **Venues, addresses, dates, opening hours and prices are invented**, spread over several countries and currencies. Each one says
  so itself: in the store, on tickets and orders, at the kiosk, in staff lists and in the back office, in practice mode or not.
- **Three weeks of invented sales** ("Example Guest 12") are loaded so that reports and the door have something to show.
- **The store's home page puts the first exhibition at the top.**

## The practice copy online

- **It is unlisted, not locked.** Anyone who has the address can open the store; the staff screens need a sign-in.
- **Search engines are told to stay away.** Only the programs that make the card of a shared link may read the shop's pages.
- **The project's own guessable address answers "nothing here".**
- **The address is not written anywhere in this repository**, because the repository is public.
