// The app's own bots, rendered from its fur renderer (see render/README.md). Jobs are a proposal.
// `top` is where each bot's head starts in its square, for its speech bubble.
export const BOTS = [
  {
    id: "domino",
    top: 0.15,
    name: "Domino",
    q: "to-dos piling up?",
    say: "I'll do them tonight.",
    stage: "#ffc4de",
  },
  {
    id: "jarvis",
    top: 0.15,
    name: "Jarvis",
    q: "inbox overload?",
    say: "Fine. I'm up.",
    stage: "#9cecdf",
  },
  {
    id: "hearth",
    top: 0.23,
    name: "Hearth",
    q: "what's for dinner?",
    say: "Soup. Trust me.",
    stage: "#c8bcff",
  },
  {
    id: "ledger",
    top: 0.22,
    name: "Ledger",
    q: "where did it all go?",
    say: "Mostly coffee.",
    stage: "#ffd9a0",
  },
  {
    id: "picasso",
    top: 0.12,
    name: "Picasso",
    q: "calendar chaos?",
    say: "Leg day moved.",
    stage: "#b9f0b0",
  },
  {
    id: "laci",
    top: 0.24,
    name: "Laci bácsi",
    q: "too much stuff?",
    say: "Sold. What else?",
    stage: "#b4d4ff",
  },
] as const;
