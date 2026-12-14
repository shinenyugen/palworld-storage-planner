import { describe, expect, test } from "vitest";
import { type Slot } from "../src/MinecraftItemBuilder";

const sampleSlot: Slot = {
  id: "minecraft:stone",
  name: "Stone",
  sprite: "",
  color: {
    rgb: [128, 128, 128],
    hsl: [0, 0, 50],
    hex: "#808080",
  },
  category: [],
  group: [],
  material: "stone",
  stack_size: 64,
  rarity: "common",
};

describe("Slot structure", () => {
  test("preserves stack size metadata", () => {
    expect(sampleSlot.stack_size).toBe(64);
  });
});
