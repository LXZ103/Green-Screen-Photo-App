// What the words in a link's address may be. The store goes by it for what it takes along, the server for what it keeps.

/** how long a campaign word may be, and an ad's mark, which is of no use when it is cut · all of a visit's words together, coded for an address */
export const MOST_WORD = 100, MOST_CLICK = 500, MOST_QUERY = 4000

/**
 * Whether this holds an email address: some mail tools put the reader's into a link. It is found with the wide ＠ of a Japanese keyboard as well, and however often
 * it was coded on its way: every service that wraps a link in one of its own makes %40 into %2540 and that into %252540.
 */
export const holdsAddress = (v: string): boolean => /@|%40|%EF%BC%A0|%EF%B9%AB/i.test(v.normalize('NFKC').replace(/%(?:25)+/g, '%'))
