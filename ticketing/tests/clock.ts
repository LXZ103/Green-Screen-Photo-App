// The tests' clock always begins on the same day and goes on from there. Some of them use exhibitions with fixed days in 2027:
// with today's date they would begin to fail by themselves once those days are over, and nobody could tell that from a real fault.
const Real = Date, by = Real.parse('2027-01-01T12:00:00Z') - Real.now(), now = () => Real.now() + by

globalThis.Date = new Proxy(Real, {
  construct: (target, given, self) => Reflect.construct(target, given.length ? given : [now()], self),
  apply: () => new Real(now()).toString(),
  get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
})
