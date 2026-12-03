/* Shared, mutable app state. Modules read and write it directly. */
export const state = {
  user: null,            // Supabase auth user
  profile: null,         // { display_name }
  welcomed: false,
  blocks: {},            // owner ids the user blocked

  mine: [],              // the user's own pets (hidden ones included)
  cache: {},             // every pet seen so far, by id

  browse: { items: [], offset: 0, done: false, loading: false, loaded: false, filter: "all", postcode: "", km: "" },

  activePet: null,       // the pet the user swipes as
  deck: [],              // pets waiting in the swipe deck
  deckKm: "",            // max distance for the deck ("" = anywhere)
  guestSeen: {},         // pets a guest already swiped past
  pending: [],           // likes saved before the user had a pet
  prompted: false,

  afterAuth: null,       // what to do after logging in: "addpet" | "swipe"
  authMode: "signup",

  step: 1,               // add-pet step
  newPhotos: [],         // [{ full, thumb, src }]
  editing: null,         // pet id being edited
  reporting: null,       // pet being reported
  reportingChat: null,   // match id being reported

  convos: [],            // conversations (my_conversations)
  chat: null,            // { id, row, msgs, seen, channel }
  inbox: null,           // realtime channel for unread badges
  matchPet: null
};

export function uid() { return state.user ? state.user.id : null; }
export function myPets() { return state.mine; }
export function petById(id) { return state.cache[id] || null; }
export function remember(p) { if (p && p.id) state.cache[p.id] = p; return p; }
