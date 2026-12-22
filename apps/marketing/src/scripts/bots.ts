// The six bots. Names are Peter's, jobs are our proposal.
export const BOTS = [
  {
    id: "moth",
    name: "Moth",
    q: "to-dos piling up?",
    say: "I'll do them tonight.",
    stage: "#8edcff",
  },
  { id: "cinder", name: "Cinder", q: "too much stuff?", say: "Sold. What else?", stage: "#ffa57d" },
  { id: "fig", name: "Fig", q: "inbox overload?", say: "Fine. I'm up.", stage: "#cbacff" },
  { id: "static", name: "Static", q: "calendar chaos?", say: "Leg day moved.", stage: "#a6bdff" },
  { id: "mochi", name: "Mochi", q: "what's for dinner?", say: "Soup. Trust me.", stage: "#ffc6bb" },
  {
    id: "sprig",
    name: "Sprig",
    q: "where did it all go?",
    say: "Mostly coffee.",
    stage: "#aeea90",
  },
] as const;
