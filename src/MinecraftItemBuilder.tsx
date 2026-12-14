import { useEffect, useMemo, useState } from "react";

import ColorSortIcon from "./assets/colorsorticon.svg?react";
import GripIcon from "./assets/gripicon.svg?react";
import NamespaceSortIcon from "./assets/namespaceicon.svg?react";
import SearchIcon from "./assets/searchicon.svg?react";
import TypeSortIcon from "./assets/typesorticon.svg?react";
import XIcon from "./assets/xicon.svg?react";

import "./MinecraftItemBuilder.css";

// Simple helper type
export interface Dictionary<T> {
  [Key: string]: T;
}

// A representation of a Minecraft double chest filter for use by Copper Golems
export interface Cell {
  id: number;
  slots: (Slot | null)[];
}

// A Minecraft item as seen in public/items.json
export interface Item {
  id: string;
  name: string;
  sprite: string;
  color: Color;
  category: string[];
  group: string[];
  material: string;
  stack_size: number;
  rarity: string;
}

// An Item, once inside a Cell, becomes a Slot
export interface Slot extends Item {
  forceAdjusted?: boolean;
  isAdjusted?: boolean;
  quantity?: number;
  isDuplicate?: true;
  originalIndex?: number;
  userSubstituted?: true; // TODO: This really doesn't do much. Use it or delete it
}

// Color of an Item
export interface Color {
  rgb: [number, number, number];
  hsl: [number, number, number];
  hex: string;
}

// Player stats imported from a Minecraft save
export interface PlayerStats {
  mined: Dictionary<number>;
  crafted: Dictionary<number>;
  used: Dictionary<number>;
  picked_up: Dictionary<number>;
  dropped: Dictionary<number>;
}

// Slots that have been selected through ctrl or shift clicking
// Mostly used for dragging items around
export interface SelectedSlot {
  cellId: number;
  slotIndex: number;
}

// Data for handling dragged items
export type DraggedSlot =
  // One item is being dragged
  | {
      cellId: number;
      slotIndex: number;
      item: Item;
      multiSelect?: false;
    }
  // Several items are being dragged
  | {
      cellId: number;
      slotIndex: number;
      item: unknown;
      multiSelect: true;
      selectedSlots: SelectedSlot[]; // TODO: Get rid of multiSelect and instead simply check whether selectedSlots contains something
    };

// Normalize an ID by replacing compound tokens with single units
function normalizeId(id: string, compounds: string[]) {
  let normalized = id;
  const replacements: { placeholder: string; original: string }[] = [];

  // TODO: Use compounds.filter(compound => normalized.includes(compound))
  compounds.forEach((compound, idx) => {
    if (normalized.includes(compound)) {
      const placeholder = `COMPOUND${idx}`;
      normalized = normalized.replace(new RegExp(compound, "g"), placeholder);
      replacements.push({ placeholder, original: compound });
    }
  });

  return { normalized, replacements };
}

// Denormalize by restoring compound tokens
function denormalizeId(
  id: string,
  replacements: {
    placeholder: string;
    original: string;
  }[]
) {
  let denormalized = id;
  replacements.forEach(({ placeholder, original }) => {
    denormalized = denormalized.replace(new RegExp(placeholder, "g"), original);
  });
  return denormalized;
}

// Calculate namespace similarity between two items
// Priority: 1) Same material, 2) Exact token matches, 3) Character similarity
function getNamespaceSimilarity(
  item1: { id: string; material: unknown } | undefined,
  item2: { id: string; material: unknown } | undefined
) {
  if (!item1 || !item2 || !item1.id || !item2.id)
    return { material: 0, tokens: 0, chars: 0 };

  // Check if materials match (highest priority)
  const materialMatch =
    item1.material && item2.material && item1.material === item2.material
      ? 1
      : 0;

  // Split IDs into tokens
  const tokens1 = item1.id.split("_");
  const tokens2 = item2.id.split("_");

  // Count exact token matches (second priority)
  // TODO: exactTokenMatches = tokens1.filter(token1 => tokens2.includes(token1)).length
  let exactTokenMatches = 0;
  for (const token1 of tokens1) {
    for (const token2 of tokens2) {
      if (token1 === token2) {
        exactTokenMatches++;
      }
    }
  }

  // Calculate character similarity between tokens (tiebreaker)
  let totalCharSimilarity = 0;
  let comparisons = 0;
  for (const token1 of tokens1) {
    for (const token2 of tokens2) {
      totalCharSimilarity += getTokenCharacterSimilarity(token1, token2);
      comparisons++;
    }
  }
  const avgCharSimilarity =
    comparisons > 0 ? totalCharSimilarity / comparisons : 0;

  return {
    material: materialMatch,
    tokens: exactTokenMatches,
    chars: avgCharSimilarity,
  };
}

// Calculate character similarity between two tokens (used as tiebreaker)
function getTokenCharacterSimilarity(token1: string, token2: string) {
  if (token1 === token2) return 1; // Perfect match

  // Determine which is shorter
  const [shorter, longer] =
    token1.length > token2.length ? [token2, token1] : [token1, token2];

  // Count matching characters
  let matches = shorter.split("").filter((c) => longer.includes(c)).length;

  // Normalize to 0-1 range
  return matches / longer.length;
}

// Calculate HSL color distance between two items
const getColorDistance = (
  item1: Item | null | undefined,
  item2: Item | null | undefined
) => {
  // TODO: if(item1?.color?.hsl == null || item2?.color?.hsl == null) return Infinity;
  if (!item1 || !item2 || !item1.color || !item2.color) return Infinity;

  const hsl1 = item1.color.hsl;
  const hsl2 = item2.color.hsl;

  if (!hsl1 || !hsl2) return Infinity;

  // Hue is circular (0-360 degrees), so we need special distance calculation
  let hueDiff = Math.abs(hsl1[0] - hsl2[0]);
  if (hueDiff > 180) hueDiff = 360 - hueDiff;

  // Normalize hue difference to 0-100 scale (like saturation and luminosity)
  hueDiff = (hueDiff / 180) * 100;

  const satDiff = Math.abs(hsl1[1] - hsl2[1]);
  const lumDiff = Math.abs(hsl1[2] - hsl2[2]);

  // Weighted Euclidean distance (hue is more important for visual similarity)
  return Math.sqrt((hueDiff * 2) ** 2 + satDiff ** 2 + lumDiff ** 2);
};

const rarityOrder: Dictionary<number> = {
  common: 0,
  uncommon: 1,
  rare: 2,
  epic: 3,
};
export function getRarityOrder(rarity: string | null | undefined) {
  if (rarity == null) return 0;
  return rarityOrder[rarity] ?? 0;
}



export default function MinecraftItemBuilder() {
  const [catalogueItems, setCatalogueItems] = useState<Item[]>([]);
  const [ownedItemIds, setOwnedItemIds] = useState<Set<string> | null>(null);
  const [importedWorldName, setImportedWorldName] = useState<string | null>(null);
  const [cells, setCells] = useState<Cell[]>(() => {
    const saved = localStorage.getItem("minecraftBuilder_cells");
    if (saved) {
      const parsedCells = JSON.parse(saved);
      // Migrate old 50-slot cells to 54-slot cells
      return parsedCells.map((cell: Cell) => {
        if (cell.slots.length === 50) {
          // Add 4 more null slots to make it 54
          return { ...cell, slots: [...cell.slots, null, null, null, null] };
        }
        return cell;
      });
    }
    return [{ id: 1, slots: Array(54).fill(null) }];
  });

  const [draggedItem, setDraggedItem] = useState<{
    item: Item;
    source: { type: unknown };
  } | null>(null);
  const [draggedSlot, setDraggedSlot] = useState<DraggedSlot | null>(null);
  const [draggedCell, setDraggedCell] = useState<number | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<string | null>(null);

  // TODO: Why not use cells.length instead?
  const [nextCellId, setNextCellId] = useState(() => {
    const saved = localStorage.getItem("minecraftBuilder_nextCellId");
    return saved ? parseInt(saved, 10) : 2;
  });

  const [searchTerm, setSearchTerm] = useState("");
  const [loading, setLoading] = useState(true);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [moveAllMode, setMoveAllMode] = useState(false);  const [playerStats, _setPlayerStats] = useState<PlayerStats>(() => {
    const saved = localStorage.getItem("minecraftBuilder_playerStats");
    return saved ? JSON.parse(saved) : null;
  }); // Player statistics from imported JSON
  const [statsSortMode, _setStatsSortMode] = useState(() => {
    const saved = localStorage.getItem("minecraftBuilder_statsSortMode");
    return saved ? saved : "none";
  }); // 'none', 'used', 'crafted', 'acquired'
  const [statsPercentRange, _setStatsPercentRange] = useState<
    [number | null, number]
  >([null, 100]); // Percentage range filter for stats (null = include all, 0-100 = only items with stats)
  const [selectedSlots, setSelectedSlots] = useState<SelectedSlot[]>([]); // Array of {cellId, slotIndex}
  const [lastSelectedSlot, setLastSelectedSlot] = useState<SelectedSlot | null>(
    null
  ); // For shift-click range selection
  const [dragOverCell, setDragOverCell] = useState<number | null>(null); // Track which cell is being dragged over
  const PALWORLD_CATEGORIES = ["Weapon", "Sphere", "Sphere Module", "Armor", "Accessory", "Material", "Consumable", "Ammo", "Ingredient", "Glider", "Schematic"] as const;
  const [selectedCategories, setSelectedCategories] = useState<Record<string, boolean>>({});
  const getPalworldCategory = (item: Item): string => {
    const id = (item.id || "").toLowerCase();
    const name = (item.name || "").toLowerCase();
    if (id.includes("schematic") || name.includes("schematic")) return "Schematic";
    if (id.includes("glider") || name.includes("glider")) return "Glider";
    if (id.includes("sphere_module") || name.includes("sphere module")) return "Sphere Module";
    if ((id.includes("sphere") || name.includes("sphere")) && !name.includes("module")) return "Sphere";
    if (/ammo|arrow|bolt|bullet|shell|rocket|cartridge/.test(name)) return "Ammo";
    if (/ring|pendant|amulet|talisman|charm|bracelet|accessory/.test(name)) return "Accessory";
    if (/helmet|armor|coat|shirt|hat|crown|mask|robe/.test(name)) return "Armor";
    if (/sword|bow|rifle|pistol|gun|spear|axe|pickaxe|club|bat|cleaver|launcher|staff|dagger|hammer/.test(name)) return "Weapon";
    if (/medicine|potion|elixir|consumable/.test(name)) return "Consumable";
    if (/berry|meat|egg|milk|honey|flour|wheat|tomato|lettuce|carrot|onion|mushroom|ingredient/.test(name)) return "Ingredient";
    return "Material";
  };
  const [catalogueWidth, setCatalogueWidth] = useState(400); // Width in pixels
  const [isDraggingDivider, setIsDraggingDivider] = useState(false);
  const [history, setHistory] = useState<Cell[][]>([]); // Store last 10 cell states for undo
  // Load items from JSON file
  useEffect(() => {
    fetch("items.json?v=" + Date.now()) // TODO: Is putting the current date in the URL really necessary?
      .then((response) => response.json())
      .then((data) => {
        // Parse category and group fields from string representations to actual arrays
        // TODO: Why are those fields in items.json not arrays already? What's preventing us from doing this ahead of time?
        const processedData = data.map(
          (item: {
            category: string | unknown[];
            group: string | unknown[];
          }) => {
            const processed = { ...item };

            // Parse category if it's a string representation of an array
            if (typeof item.category === "string") {
              try {
                // Convert Python-style list string to JSON array string
                //  we should probably change the json file to have actuall json array and not a string array
                const jsonStr = item.category.replace(/'/g, '"');
                processed.category = JSON.parse(jsonStr);
              } catch (_e) {
                processed.category = [];
              }
            }

            // Parse group if it's a string representation of an array
            if (typeof item.group === "string") {
              try {
                // Convert Python-style list string to JSON array string
                const jsonStr = item.group.replace(/'/g, '"');
                processed.group = JSON.parse(jsonStr);
              } catch (_e) {
                processed.group = [];
              }
            }

            return processed;
          }
        );

        setCatalogueItems(processedData);

        const savedCells = localStorage.getItem("minecraftBuilder_cells");
        if (savedCells) {
          try {
            const parsedCells = JSON.parse(savedCells);
            const restoredCells = parsedCells.map(
              (cell: { slots: unknown[] }) => ({
                ...cell,
                slots: cell.slots.map((slot) => {
                  if (!slot || typeof slot !== "object" || !("id" in slot))
                    return null;
                  // Match item by id from catalogue
                  return (
                    processedData.find(
                      (item: { id: string }) => item.id === slot.id
                    ) || null
                  );
                }),
              })
            );
            setCells(restoredCells);
          } catch (e) {
            console.error("Error restoring cells:", e);
          }
        }

        setLoading(false);
      })
      .catch((error) => {
        console.error("Error loading items:", error);
        // should probably be another error msg
        alert(
          "Failed to load items.json. Make sure the file exists in the same folder."
        );
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    localStorage.setItem("minecraftBuilder_cells", JSON.stringify(cells));
  }, [cells]);

  useEffect(() => {
    localStorage.setItem("minecraftBuilder_nextCellId", nextCellId.toString());
  }, [nextCellId]);

  useEffect(() => {
    if (playerStats) {
      localStorage.setItem(
        "minecraftBuilder_playerStats",
        JSON.stringify(playerStats)
      );
    } else {
      localStorage.removeItem("minecraftBuilder_playerStats");
    }
  }, [playerStats]);

  useEffect(() => {
    localStorage.setItem("minecraftBuilder_statsSortMode", statsSortMode);
  }, [statsSortMode]);

  // Handle divider dragging
  useEffect(() => {
    const handleMouseMove = (e: { clientX: number }) => {
      if (isDraggingDivider) {
        const newWidth = e.clientX;
        if (newWidth >= 300 && newWidth <= 800) {
          setCatalogueWidth(newWidth);
        }
      }
    };

    const handleMouseUp = () => {
      setIsDraggingDivider(false);
    };

    if (isDraggingDivider) {
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
      return () => {
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
      };
    }
  }, [isDraggingDivider]);

  const usedItemIds = useMemo(() => {
    const used = new Set();
    cells.forEach((cell) => {
      cell.slots.forEach((slot) => {
        if (slot) used.add(slot.id);
      });
    });
    return used;
  }, [cells]);

  // Calculate tag suggestions (only include tags that appear on more than 2 items)

  const availableItems = useMemo(() => {
    let filtered = catalogueItems.filter((item) => !usedItemIds.has(item.id));
    if (ownedItemIds !== null) {
      filtered = filtered.filter((item) => ownedItemIds.has(item.id.toLowerCase()));
    }
    const activeCats = Object.keys(selectedCategories).filter((k) => selectedCategories[k]);
    if (activeCats.length > 0) filtered = filtered.filter((item) => activeCats.includes(getPalworldCategory(item)));

    // Apply search filter with enhanced logic
    if (searchTerm !== "") {
      // Split by comma for OR groups
      const orGroups = searchTerm
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0);

      filtered = filtered.filter((item) => {
        const itemName = item.name.toLowerCase();
        const itemId = item.id.toLowerCase();

        // Item matches if ANY OR group matches
        return orGroups.some((orGroup) => {
          // Split by & for AND terms within the group
          const andTerms = orGroup
            .split("&")
            .map((t) => t.trim())
            .filter((t) => t.length > 0);

          // All AND terms must match for this OR group to match
          return andTerms.every((term) => {
            const termLower = term.toLowerCase();

            // Check if term ends with underscore (isolated term match)
            if (termLower.endsWith("_")) {
              const isolatedTerm = termLower.slice(0, -1);
              // Match as isolated word in ID (e.g., "stone_" matches "stone_bricks" but not "sandstone")
              const regex = new RegExp(`(^|_)${isolatedTerm}(_|$)`);
              return regex.test(itemId);
            } else {
              // Regular substring match on name
              return itemName.includes(termLower);
            }
          });
        });
      });
    }
    // Apply stats-based sorting and filtering if enabled
    if (statsSortMode !== "none" && playerStats) {
      // Only filter out items without stats if min is not null (0 or higher)
      const excludeItemsWithoutStats = statsPercentRange[0] !== null;

      // Calculate scores for all items
      const itemsWithScores = filtered.map((item) => {
        let score = 0;

        // Check if item has ANY relevant stats (mined, crafted, used, picked_up, dropped)
        const hasStats = !!(
          playerStats.mined?.[item.id] ||
          playerStats.crafted?.[item.id] ||
          playerStats.used?.[item.id] ||
          playerStats.picked_up?.[item.id] ||
          playerStats.dropped?.[item.id]
        );

        // Calculate score based on selected sort mode
        if (statsSortMode === "used") {
          score = playerStats.used?.[item.id] || 0;
        } else if (statsSortMode === "crafted") {
          score = playerStats.crafted?.[item.id] || 0;
        } else if (statsSortMode === "acquired") {
          // Calculate acquired score: picked_up - dropped
          const pickedUp = playerStats.picked_up?.[item.id] || 0;
          const dropped = playerStats.dropped?.[item.id] || 0;
          score = pickedUp - dropped;
        }

        return { item, score, hasStats };
      });

      // If min > 0, filter out items without stats (they're treated as having score 0/null)
      let itemsToProcess = itemsWithScores;
      if (excludeItemsWithoutStats) {
        itemsToProcess = itemsWithScores.filter(({ hasStats }) => hasStats);
      }

      // Sort by score to prepare for percentile-based filtering
      const sortedItems = [...itemsToProcess].sort((a, b) => b.score - a.score);

      if (sortedItems.length > 0) {
        // Use percentile-based filtering instead of score-based
        // This counters Zipf distribution by filtering based on item count rather than score range
        const totalItems = sortedItems.length;

        // Apply logarithmic mapping to counter Zipf distribution
        // sortedItems is ordered highest score first (index 0 = best item, last index = worst item)
        // Slider semantics:
        //   - statsPercentRange[0] (bottom slider) = minimum RANK (0 = worst items, 100 = best items)
        //   - statsPercentRange[1] (top slider) = maximum RANK (0 = worst items, 100 = best items)
        //   - 0-100 shows all items
        //   - 50-100 shows top half (best items)
        //   - 0-50 shows bottom half (worst items)
        const mapPercentile = (linearPercent: number) => {
          if (linearPercent === 0) return 0;
          if (linearPercent === 100) return 100;
          // Use exponential curve: y = (e^(x/k) - 1) / (e^(100/k) - 1) * 100
          // k controls curve steepness, lower = more aggressive at start
          const k = 30;
          const normalized =
            (Math.exp(linearPercent / k) - 1) / (Math.exp(100 / k) - 1);
          return normalized * 100;
        };

        // Map slider percentages (rank) to array indices (inverted because array is best-first)
        // null means include all items from the bottom
        const mappedMinRank =
          statsPercentRange[0] == null
            ? 0
            : mapPercentile(statsPercentRange[0]); // 0-100 rank
        const mappedMaxRank = mapPercentile(statsPercentRange[1] ?? 100); // 0-100 rank

        // Convert rank to index: rank 0 = last index (worst), rank 100 = index 0 (best)
        // minIndex should be the WORSE of the two bounds (higher index)
        // maxIndex should be the BETTER of the two bounds (lower index)
        const maxIndex = Math.ceil(((100 - mappedMinRank) / 100) * totalItems);
        const minIndex = Math.floor(((100 - mappedMaxRank) / 100) * totalItems);

        filtered = sortedItems
          .slice(minIndex, maxIndex)
          .map(({ item }) => item);
      } else {
        filtered = [];
      }
    }

    return filtered;
  }, [
    catalogueItems,
    usedItemIds,
    searchTerm,
    selectedCategories,
    statsSortMode,
    playerStats,
    statsPercentRange,
    ownedItemIds,
    importedWorldName,
  ]);

  // Save current state to history (keep last 10)
  const saveToHistory = () => {
    // Efficient shallow clone of cells
    const cellsSnapshot = cells.map(
      (cell): Cell => ({
        ...cell,
        slots: [...cell.slots],
      })
    );

    const newHistory = [...history, cellsSnapshot];
    if (newHistory.length > 10) {
      newHistory.shift(); // Remove oldest state
    }
    setHistory(newHistory);
  };

  // Undo the last action
  const undo = () => {
    const previousState = history.at(-1);
    if (previousState == null) return;
    setCells(previousState);
    setHistory(history.slice(0, -1)); // Remove the state we just restored
  };

  // Ctrl+Z handler
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "z") {
        e.preventDefault();
        undo();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [history, cells]);

  // Auto-scroll when dragging near viewport edges or outside window
  useEffect(() => {
    let scrollInterval: NodeJS.Timeout | null = null;
    let lastMouseY: number | null = null;
    let isOutsideWindow = false;

    const updateScroll = () => {
      const isDragging = draggedItem || draggedCell || draggedSlot;

      if (!isDragging) {
        if (scrollInterval) {
          clearInterval(scrollInterval);
          scrollInterval = null;
        }
        return;
      }

      const scrollSpeed = 10;
      const scrollThreshold = 50; // Start scrolling within 50px of edge
      const viewportHeight = window.innerHeight;

      // Clear existing interval
      if (scrollInterval) {
        clearInterval(scrollInterval);
        scrollInterval = null;
      }

      // If mouse left the window, use last known position to determine direction
      if (isOutsideWindow && lastMouseY !== null) {
        if (lastMouseY < scrollThreshold) {
          // Was near top, scroll up
          scrollInterval = setInterval(() => {
            window.scrollBy(0, -scrollSpeed);
          }, 16);
        } else if (lastMouseY > viewportHeight - scrollThreshold) {
          // Was near bottom, scroll down
          scrollInterval = setInterval(() => {
            window.scrollBy(0, scrollSpeed);
          }, 16);
        }
      }
      // Mouse is inside window
      else if (lastMouseY !== null) {
        if (lastMouseY < scrollThreshold) {
          scrollInterval = setInterval(() => {
            window.scrollBy(0, -scrollSpeed);
          }, 16);
        } else if (lastMouseY > viewportHeight - scrollThreshold) {
          scrollInterval = setInterval(() => {
            window.scrollBy(0, scrollSpeed);
          }, 16);
        }
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      lastMouseY = e.clientY;
      isOutsideWindow = false;
      updateScroll();
    };

    const handleMouseLeave = () => {
      // Keep last known position and mark as outside
      isOutsideWindow = true;
      updateScroll();
    };

    const handleMouseEnter = () => {
      isOutsideWindow = false;
    };

    const handleMouseUp = () => {
      if (scrollInterval) {
        clearInterval(scrollInterval);
        scrollInterval = null;
      }
      lastMouseY = null;
      isOutsideWindow = false;
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseleave", handleMouseLeave);
    window.addEventListener("mouseenter", handleMouseEnter);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("dragend", handleMouseUp);

    return () => {
      if (scrollInterval) clearInterval(scrollInterval);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseleave", handleMouseLeave);
      window.removeEventListener("mouseenter", handleMouseEnter);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("dragend", handleMouseUp);
    };
  }, [draggedItem, draggedCell, draggedSlot]);

  const addCell = () => {
    saveToHistory();
    setCells([...cells, { id: nextCellId, slots: Array(54).fill(null) }]);
    setNextCellId(nextCellId + 1);
  };

  const removeCell = (cellId: number) => {
    saveToHistory();
    setCells(cells.filter((c) => c.id !== cellId));
  };

  // Extract owned item IDs from imported Palworld JSON or decompressed save data
  const extractItemIdsFromPayload = (data: unknown, out: Set<string>) => {
    if (!data) return;
    if (Array.isArray(data)) {
      for (const entry of data) extractItemIdsFromPayload(entry, out);
      return;
    }
    if (typeof data === "object") {
      for (const [key, val] of Object.entries(data as Record<string, unknown>)) {
        if ((key === "ItemId" || key === "itemId" || key === "StaticId" || key === "staticId") && typeof val === "string") {
          out.add(val.trim().toLowerCase());
        }
        extractItemIdsFromPayload(val, out);
      }
    }
  };

  const handleWorldFileImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.name.toLowerCase().endsWith(".json")) {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const found = new Set<string>();
        extractItemIdsFromPayload(parsed, found);
        setOwnedItemIds(found);
        setImportedWorldName(file.name);
      } else {
        alert("Direct .sav binary parsing is not wired yet—export your save to JSON first or connect a GVAS/Oodle/zlib parser.");
      }
    } catch (err) {
      alert("Failed to read world file: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      event.target.value = "";
    }
  };

  // Import player statistics from JSON

  // Slot selection handler
  const handleSlotClick = (
    e: React.MouseEvent<HTMLDivElement, MouseEvent>,
    cellId: number,
    slotIndex: number,
    item: unknown
  ) => {
    if (!item) return; // Can't select empty slots

    const isAlreadySelected = selectedSlots.some(
      (s) => s.cellId === cellId && s.slotIndex === slotIndex
    );

    if (e.shiftKey && lastSelectedSlot && lastSelectedSlot.cellId === cellId) {
      // Shift-click: Select range from last selected to current
      const startIndex = Math.min(lastSelectedSlot.slotIndex, slotIndex);
      const endIndex = Math.max(lastSelectedSlot.slotIndex, slotIndex);

      const rangeSelection = [];
      const cell = cells.find((c) => c.id === cellId);
      // TODO: Use cell.slots.slice()
      for (let i = startIndex; i <= endIndex; i++) {
        if (cell?.slots[i]) {
          // Only select filled slots
          rangeSelection.push({ cellId, slotIndex: i });
        }
      }
      setSelectedSlots(rangeSelection);
    } else if (e.ctrlKey || e.metaKey) {
      // Ctrl-click: Toggle selection
      if (isAlreadySelected) {
        setSelectedSlots(
          selectedSlots.filter(
            (s) => !(s.cellId === cellId && s.slotIndex === slotIndex)
          )
        );
      } else {
        setSelectedSlots([...selectedSlots, { cellId, slotIndex }]);
      }
      setLastSelectedSlot({ cellId, slotIndex });
    } else {
      // Normal click: Deselect if clicking already selected item, otherwise select only this slot
      if (isAlreadySelected && selectedSlots.length === 1) {
        // Clicking the only selected item - deselect it
        setSelectedSlots([]);
        setLastSelectedSlot(null);
      } else {
        // Select only this slot
        setSelectedSlots([{ cellId, slotIndex }]);
        setLastSelectedSlot({ cellId, slotIndex });
      }
    }
  };

  // Clear selection when clicking empty space
  const handleBackgroundClick = () => {
    setSelectedSlots([]);
    setLastSelectedSlot(null);
  };

  // Item drag handlers
  const handleItemDragStart = (
    e: React.DragEvent<HTMLDivElement>,
    item: Item,
    source: (SelectedSlot & { type: "slot" }) | { type: "catalogue" } // TODO: Ugly. Split this up in 2 different handlers.
  ) => {
    if (source.type === "catalogue") {
      setDraggedItem({ item, source });
    } else if (source.type === "slot") {
      // Check if dragging a selected slot
      const isDraggingSelected = selectedSlots.some(
        (s) => s.cellId === source.cellId && s.slotIndex === source.slotIndex
      );

      if (isDraggingSelected && selectedSlots.length > 1) {
        // Dragging multiple selected items
        setDraggedItem({ item, source });
        setDraggedSlot({
          cellId: source.cellId,
          slotIndex: source.slotIndex,
          item,
          multiSelect: true,
          selectedSlots: [...selectedSlots],
        });
      } else {
        // Dragging single item
        setDraggedItem({ item, source });
        setDraggedSlot({
          cellId: source.cellId,
          slotIndex: source.slotIndex,
          item,
        });
      }
    }
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", ""); // Improves drag performance
  };

  const handleItemDragEnd = (_: unknown) => {
    setDraggedItem(null);
    setDraggedSlot(null);
    setDragOverSlot(null);
  };

  const handleItemDragOver = (
    e: React.DragEvent<HTMLDivElement>,
    cellId: number,
    slotIndex: unknown
  ) => {
    // Skip if we're dragging a cell (not an item)
    if (draggedCell) {
      e.stopPropagation(); // Prevent event from bubbling to cell
      return;
    }

    e.preventDefault();
    e.dataTransfer.dropEffect = "move";

    // Update drag over state for visual feedback
    const slotKey = `${cellId}-${slotIndex}`;
    if (dragOverSlot !== slotKey) {
      setDragOverSlot(slotKey);
    }
  };

  const handleItemDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    // Skip if we're dragging a cell (not an item)
    if (draggedCell) {
      return;
    }

    if (!(e.relatedTarget instanceof Node))
      throw Error("Event's relatedTarget is not a Node");

    // Only clear if we're actually leaving (not entering a child)
    if (!e.currentTarget.contains(e.relatedTarget)) {
      setDragOverSlot(null);
    }
  };

  const handleItemDrop = (
    e: React.DragEvent<HTMLDivElement>,
    cellId: number,
    slotIndex: number
  ) => {
    // Skip if we're dragging a cell (not an item)
    if (draggedCell) {
      return;
    }

    e.preventDefault();
    e.stopPropagation(); // Stop event from bubbling to cell drop handlerz
    setDragOverSlot(null);

    


    saveToHistory(); // Save state before making changes

    if (draggedItem && draggedItem.source.type === "catalogue") {
      // Dragging from catalogue - always INSERT (displace items)
      if (moveAllMode) {
        // Fill all empty slots with filtered items (skip slot 0)
        setCells(
          cells.map((cell) => {
            if (cell.id === cellId) {
              const newSlots = [...cell.slots];
              let itemIndex = 0;

              // Start at i = 1 to skip reserved slot 0
              // TODO: Use for (const slot of newSlots.slice(1))
              for (
                let i = 1;
                i < newSlots.length && itemIndex < availableItems.length;
                i++
              ) {
                if (newSlots[i] === null) {
                  newSlots[i] = availableItems[itemIndex] ?? null;
                  itemIndex++;
                }
              }

              return { ...cell, slots: newSlots };
            }
            return cell;
          })
        );
      } else {
        // Single item from catalogue - INSERT at target position
        setCells(
          cells.map((cell) => {
            if (cell.id === cellId) {
              const newSlots = [...cell.slots];


              // Insert at the target position, shifting everything right
              // Shift items from the end backwards to make room
              // Use newSlots.splice()
              for (let i = 53; i > slotIndex; i--) {
                newSlots[i] = newSlots[i - 1] ?? null;
              }

              // Place the new item at the target slot
              newSlots[slotIndex] = draggedItem.item;


              return { ...cell, slots: newSlots };
            }
            return cell;
          })
        );
      }
    } else if (draggedSlot) {
      if (draggedSlot.multiSelect) {
        // Dragging multiple selected items
        const itemsToMove: {
          item: Item;
          sourceCellId: unknown;
          sourceSlotIndex: number;
        }[] = [];

        // Collect items from selected slots (sorted by slot index)
        const sortedSelection = [...draggedSlot.selectedSlots].sort((a, b) => {
          if (a.cellId !== b.cellId) return a.cellId - b.cellId;
          return a.slotIndex - b.slotIndex;
        });

        sortedSelection.forEach((slot) => {
          const sourceCell = cells.find((c) => c.id === slot.cellId);
          const itemToMove = sourceCell?.slots[slot.slotIndex];
          if (sourceCell && itemToMove) {
            itemsToMove.push({
              item: itemToMove,
              sourceCellId: slot.cellId,
              sourceSlotIndex: slot.slotIndex,
            });
          }
        });

        // Check if we're moving within the same cell
        const isSameCell = itemsToMove.every(
          (item) => item.sourceCellId === cellId
        );

        // Proceed with the move
        setCells(
          cells.map((cell) => {
            if (cell.id === cellId) {
              // Working with the target cell
              let newSlots = [...cell.slots];

              if (isSameCell) {
                // Moving within same cell - remove selected items, then insert at drop position
                const selectedIndices = draggedSlot.selectedSlots
                  .filter((s) => s.cellId === cellId)
                  .map((s) => s.slotIndex)
                  .filter((idx) => idx > 0) // Exclude slot 0
                  .sort((a, b) => a - b);

                // Step 1: Collect selected items
                const selectedItems = selectedIndices.map(
                  (idx) => newSlots[idx]
                );

                // Step 2: Create array without selected items and compact it
                const remainingItems = [];
                // TODO: use newSlots.filter()
                for (let i = 1; i < 54; i++) {
                  if (!selectedIndices.includes(i) && newSlots[i] !== null) {
                    remainingItems.push(newSlots[i]);
                  }
                }

                // Step 3: Find where to insert in the compacted remaining array
                // We want selected items to take the exact drop slot position
                // So count non-selected items that will be BEFORE the drop position in final arrangement
                // This means: items before drop slot, OR items at drop slot if we're inserting after them
                let insertPosition = 0;
                const isTargetAfterSelection =
                  slotIndex > (selectedIndices.at(-1) ?? 0);

                // TODO: I think this is basically insertPosition = Min(slotIndex - 1, remainingItems.length) plus or minus 1
                for (let i = 1; i < slotIndex; i++) {
                  if (!selectedIndices.includes(i) && newSlots[i] !== null) {
                    insertPosition++;
                  }
                }

                // If target is after the selection, also count the target itself
                if (
                  isTargetAfterSelection &&
                  !selectedIndices.includes(slotIndex) &&
                  newSlots[slotIndex] !== null
                ) {
                  insertPosition++;
                }

                // Step 4: Insert selected items at the calculated position
                // TODO: Just put the null at the beginning here...
                const finalItems = [
                  ...remainingItems.slice(0, insertPosition),
                  ...selectedItems,
                  ...remainingItems.slice(insertPosition),
                ];

                // Step 5: Build final 54-slot array
                // TODO: ...then finalItems.slice(0,54) if you think it might be too big
                const finalSlots: (Item | null)[] = [null]; // Slot 0
                for (let i = 0; i < 54; i++) {
                  finalSlots.push(finalItems[i] || null);
                }

                return { ...cell, slots: finalSlots };
              } else {
                // Moving from different cell(s)
                // Step 1: Remove items being moved from source cells (if this is a source cell)
                itemsToMove.forEach(({ sourceCellId, sourceSlotIndex }) => {
                  if (cell.id === sourceCellId) {
                    newSlots[sourceSlotIndex] = null;
                  }
                });

                // Step 2: Compact to remove gaps (preserve slot 0)
                let compacted = newSlots
                  .slice(1)
                  .filter((slot) => slot !== null);

                // Step 3: Calculate insertion point in compacted array
                let insertIndex = Math.max(0, slotIndex - 1);
                // Adjust if some slots before target were null
                let nullsBefore = 0;
                // TODO: nullsBefore = cell.slots.slice(0, slotIndex).filter((item) => item === null).length
                for (let i = 1; i < slotIndex && i < cell.slots.length; i++) {
                  if (cell.slots[i] === null) nullsBefore++;
                }
                insertIndex = Math.max(0, insertIndex - nullsBefore);
                insertIndex = Math.min(insertIndex, compacted.length);

                // Step 4: Check if items will fit (53 usable slots)
                const totalItems = compacted.length + itemsToMove.length;
                if (totalItems > 54) {
                  // Won't fit - cancel operation
                  // Return original slots for this cell
                  return cell;
                }

                // Step 5: Insert moved items at insertion point
                const finalSlots: (Item | null)[] = [
                  ...compacted.slice(0, insertIndex),
                  ...itemsToMove.map((item) => item.item),
                  ...compacted.slice(insertIndex),
                ];

                // Pad with nulls
                // TODO: Use finalSlots.concat(Array(Math.max(53 - finalSlots.length, 0)).fill(null))
                //       Maybe even make a pad() function out of that?
                while (finalSlots.length < 54) {
                  finalSlots.push(null);
                }

                // Reconstruct with slot 0 as null
                return { ...cell, slots: [null, ...finalSlots] };
              }
            } else {
              // Not the target cell - just remove moved items and compact
              const newSlots = [...cell.slots];
              itemsToMove.forEach(({ sourceCellId, sourceSlotIndex }) => {
                if (cell.id === sourceCellId) {
                  newSlots[sourceSlotIndex] = null;
                }
              });

              // Compact slots 1-53, preserve slot 0
              const compacted: (Item | null)[] = newSlots
                .slice(1)
                .filter((slot) => slot !== null);

              // TODO: compacted.concat(Array(53 - compacted.length).fill(null))
              while (compacted.length < 54) {
                compacted.push(null);
              }

              return { ...cell, slots: [null, ...compacted] };
            }
          })
        );

        setSelectedSlots([]);
        setLastSelectedSlot(null);
      } else {
        // Dragging single item - INSERT (displace items)
        const isSameCell = draggedSlot.cellId === cellId;

        setCells(
          cells.map((cell) => {
            const newSlots = [...cell.slots];

            if (isSameCell && cell.id === cellId) {
              // Moving within same cell - same logic as catalogue drop
              const sourceIndex = draggedSlot.slotIndex;
              const targetIndex = slotIndex;

              if (sourceIndex === targetIndex) {
                // Dropping on same slot - no change
                return cell;
              }

              // Don't allow dropping in slot 0
              if (targetIndex === 0) {
                return cell;
              }

              // Save the item being moved
              const item = newSlots[sourceIndex] ?? null;

              // Create a clean copy without the source item
              const slotsWithoutSource: (Item | null)[] = [];
              // TODO: newSlots.splice(sourceIndex, 1)
              for (let i = 0; i < 54; i++) {
                if (i !== sourceIndex) {
                  slotsWithoutSource.push(newSlots[i] ?? null);
                }
              }
              // Now slotsWithoutSource has 53 elements

              // Build final array by inserting at target position
              const finalSlots = [
                ...slotsWithoutSource.slice(0, targetIndex), // Add everything before target
                item, // Insert the item at target
                ...slotsWithoutSource.slice(targetIndex), // Add everything from target onwards
              ].slice(0, 54);


              return { ...cell, slots: finalSlots };
            } else if (cell.id === draggedSlot.cellId) {
              // Source cell - remove item
              newSlots[draggedSlot.slotIndex] = null;
              return { ...cell, slots: newSlots };
            } else if (cell.id === cellId) {
              // Target cell - insert item at exact position
              // Don't allow dropping in slot 0
              if (slotIndex === 0) {
                return cell;
              }

              // Place the item at the target slot
              const finalSlots = [
                ...newSlots.slice(0, slotIndex),
                draggedSlot.item,
                ...newSlots.slice(slotIndex),
              ].slice(0, 54);

              // Ensure slot 0 is null
              finalSlots[0] = null;

              return { ...cell, slots: finalSlots };
            }

            return cell;
          })
        );
      }
    }

    setDraggedItem(null);
    setDraggedSlot(null);
  };

  // Sort cell items by color similarity (greedy nearest neighbor)
  const sortCellByColor = (cellId: number) => {
    saveToHistory();

    setCells(
      cells.map((cell) => {
        if (cell.id !== cellId) return cell;

        // Get all non-null items
        const items = cell.slots.filter((item) => item !== null);
        if (items.length <= 1) return cell; // Nothing to sort

        // Greedy nearest neighbor algorithm
        // TODO: None of this is necessary. It's not even quicksort. Just use items.sort(...)
        const sorted: (Item | null)[] = items.slice(0, 1); // Start with first item
        const remaining = items.slice(1);

        while (remaining.length > 0) {
          const current = sorted[sorted.length - 1];

          // Find closest item to current
          let closestIndex = 0;
          let closestDistance = getColorDistance(current, remaining[0]);

          for (let i = 1; i < remaining.length; i++) {
            const distance = getColorDistance(current, remaining[i]);
            if (distance < closestDistance) {
              closestDistance = distance;
              closestIndex = i;
            }
          }

          // Add closest item to sorted list and remove from remaining
          sorted.push(remaining[closestIndex] ?? null);
          remaining.splice(closestIndex, 1);
        }

        // Pad with nulls to maintain 53 usable slots
        // TODO: sorted.concat(Array(Math.max(53 - sorted.length, 0)).fill(null))
        while (sorted.length < 54) {
          sorted.push(null);
        }

        // Reconstruct with slot 0 as null
        return { ...cell, slots: sorted };
      })
    );
  };

  // Load and parse compound tokens that must stay together
  const [compoundTokens, setCompoundTokens] = useState<string[]>([]);

  useEffect(() => {
    fetch("stokens.txt?v=" + Date.now())
      .then((response) => response.text())
      .then((text) => {
        const tokens = text
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.length > 0);
        // Sort by length descending to match longer compounds first
        tokens.sort((a, b) => b.length - a.length);
        setCompoundTokens(tokens);
      })
      .catch((err) => console.error("Failed to load compound tokens:", err));
  }, []);

  // Find the best split point for all items in a cell
  // Returns the index where we should split tokens into [prefix tokens] and [suffix tokens]
  const findBestSplitPoint = (items: Item[]) => {
    if (items.length === 0) return 1;

    // Normalize all IDs first
    const normalized = items.map((item) => {
      const { normalized: normId, replacements } = normalizeId(
        item.id,
        compoundTokens
      );
      return { id: normId, replacements };
    });

    // Get all tokenized normalized IDs
    const allTokens = normalized.map((n) => n.id.split("_"));
    const maxLength = Math.max(...allTokens.map((t) => t.length));

    // Try each possible split point and score it
    let bestSplit = 1; // Default: split after first token
    let bestScore = 0;

    for (let splitIdx = 1; splitIdx < maxLength; splitIdx++) {
      // Count unique prefixes and suffixes at this split point
      const prefixes = new Set();
      const suffixes = new Set();

      // TODO: This could be a filter().map() then feed it to the Set constructor
      allTokens.forEach((tokens) => {
        if (tokens.length >= splitIdx) {
          const prefix = tokens.slice(0, splitIdx).join("_");
          const suffix = tokens.slice(splitIdx).join("_");
          if (prefix) prefixes.add(prefix);
          if (suffix) suffixes.add(suffix);
        }
      });

      // Good split: both prefixes and suffixes have variety, and they're balanced
      // Score = min(uniquePrefixes, uniqueSuffixes) to favor balanced splits
      const score = Math.min(prefixes.size, suffixes.size);

      if (score > bestScore) {
        bestScore = score;
        bestSplit = splitIdx;
      }
    }

    return bestSplit;
  };

  // Split an item ID into prefix and suffix based on split point
  // Returns { prefix: string, suffix: string }
  const splitItemId = (
    item: Slot | undefined,
    splitPoint: number | undefined
  ) => {
    if (!item || !item.id) return { prefix: "", suffix: "" };

    // Normalize the ID
    const { normalized, replacements } = normalizeId(item.id, compoundTokens);

    // Split normalized ID
    const tokens = normalized.split("_");
    const prefixNorm = tokens.slice(0, splitPoint).join("_");
    const suffixNorm = tokens.slice(splitPoint).join("_");

    // Denormalize back
    const prefix = denormalizeId(prefixNorm, replacements);
    const suffix = denormalizeId(suffixNorm, replacements);

    return { prefix, suffix };
  };

  // Sort cell items by namespace: groups by prefix, arranges suffixes in sequence
  // Example: [pale_oak_planks, pale_oak_stairs, pale_oak_slab, dark_oak_planks, dark_oak_stairs, dark_oak_slab]
  const sortCellByNamespace = (cellId: number) => {
    saveToHistory();

    setCells(
      cells.map((cell) => {
        if (cell.id !== cellId) return cell;

        const items = cell.slots.filter((item) => item !== null);
        if (items.length <= 1) return cell;

        // Find the best split point for this cell
        const splitPoint = findBestSplitPoint(items);

        // Split all items
        const itemsWithSplit = items.map((item) => {
          const { prefix, suffix } = splitItemId(item, splitPoint);
          return { item, prefix, suffix };
        });

        // Group by prefix
        const groups: Dictionary<typeof itemsWithSplit> = {};
        itemsWithSplit.forEach(({ item, prefix, suffix }) => {
          const key = prefix || "_no_prefix";
          if (!groups[key]) groups[key] = [];
          groups[key].push({ item, prefix, suffix });
        });

        const sorted = [];

        // Establish pattern from first group
        const firstKey =
          splitItemId(items[0], splitPoint).prefix || "_no_prefix";
        const firstGroup = groups[firstKey];

        if (firstGroup && firstGroup.length > 0) {
          // Sort first group by similarity, extract suffix pattern
          const firstSorted = firstGroup.slice(0, 1);
          const remaining = firstGroup.slice(1);

          // TODO: No. Stop. This is array sorting. Put this stuff in a sort()
          while (remaining.length > 0) {
            const current = firstSorted[firstSorted.length - 1];
            let bestIdx = 0;
            let bestSim = getNamespaceSimilarity(
              current?.item,
              remaining[0]?.item
            );

            for (let i = 1; i < remaining.length; i++) {
              const sim = getNamespaceSimilarity(
                current?.item,
                remaining[i]?.item
              );
              if (
                sim.tokens > bestSim.tokens ||
                (sim.tokens === bestSim.tokens && sim.chars > bestSim.chars)
              ) {
                bestSim = sim;
                bestIdx = i;
              }
            }

            const bestItem = remaining[bestIdx];
            if (bestItem == null)
              throw Error(
                "This isn't supposed to be reached. This is a type guard to make the linter happy. At least until the code is reworked..."
              );
            firstSorted.push(bestItem);
            remaining.splice(bestIdx, 1);
          }

          // Extract suffix pattern
          const pattern = firstSorted.map(({ suffix }) => suffix);

          // Add first group
          sorted.push(...firstSorted.map(({ item }) => item));
          delete groups[firstKey];

          // Apply pattern to other groups
          Object.values(groups).forEach((group) => {
            const groupSorted = [];

            // TODO: Could probably fill groupSorted with a map() instead
            pattern.forEach((pat) => {
              const idx = group.findIndex(({ suffix }) => suffix === pat);
              if (idx !== -1) {
                groupSorted.push(group[idx]?.item);
                group.splice(idx, 1);
              }
            });

            // Add remaining
            groupSorted.push(...group.map(({ item }) => item));
            sorted.push(...groupSorted);
          });
        }

        // Pad with nulls to maintain 53 usable slots
        // TODO: sorted.concat(Array(Math.max(53 - sorted.length, 0)).fill(null))
        while (sorted.length < 54) {
          sorted.push(null);
        }

        // Reconstruct with slot 0 as null
        return { ...cell, slots: [null, ...sorted] };
      })
    );
  };

  // Sort cell items by type: groups by suffix, arranges prefixes in sequence
  // Example: [pale_oak_planks, dark_oak_planks, pale_oak_stairs, dark_oak_stairs]
  const sortCellByType = (cellId: number) => {
    saveToHistory();

    setCells(
      cells.map((cell) => {
        if (cell.id !== cellId) return cell;

        const items = cell.slots.filter((item) => item !== null);
        if (items.length <= 1) return cell;

        // Find the best split point for this cell
        const splitPoint = findBestSplitPoint(items);

        // Split all items
        const itemsWithSplit = items.map((item) => {
          const { prefix, suffix } = splitItemId(item, splitPoint);
          return { item, prefix, suffix };
        });

        // Group by suffix (type)
        const groups: Dictionary<typeof itemsWithSplit> = {};
        itemsWithSplit.forEach(({ item, prefix, suffix }) => {
          const key = suffix || "_no_suffix";
          if (!groups[key]) groups[key] = [];
          groups[key].push({ item, prefix, suffix });
        });

        const sorted = [];

        // Establish prefix order from first type group
        const firstKey =
          splitItemId(items[0], splitPoint).suffix || "_no_suffix";
        const firstGroup = groups[firstKey];

        if (firstGroup && firstGroup.length > 0) {
          // Sort first group by similarity, extract prefix order
          const firstSorted = firstGroup.slice(0, 1);
          const remaining = firstGroup.slice(1);

          // TODO: Use sort()
          while (remaining.length > 0) {
            const current = firstSorted[firstSorted.length - 1];
            let bestIdx = 0;
            let bestSim = getNamespaceSimilarity(
              current?.item,
              remaining[0]?.item
            );

            for (let i = 1; i < remaining.length; i++) {
              const sim = getNamespaceSimilarity(
                current?.item,
                remaining[i]?.item
              );
              if (
                sim.tokens > bestSim.tokens ||
                (sim.tokens === bestSim.tokens && sim.chars > bestSim.chars)
              ) {
                bestSim = sim;
                bestIdx = i;
              }
            }

            const bestItem = remaining[bestIdx];
            if (bestItem == null)
              throw Error(
                "This isn't supposed to be reached. This is a type guard to make the linter happy. At least until the code is reworked..."
              );
            firstSorted.push(bestItem);
            remaining.splice(bestIdx, 1);
          }

          // Extract prefix order
          const prefixOrder = firstSorted.map(({ prefix }) => prefix);

          // Add first group
          sorted.push(...firstSorted.map(({ item }) => item));
          delete groups[firstKey];

          // Apply prefix order to other suffix groups
          Object.values(groups).forEach((group) => {
            const groupSorted = [];

            prefixOrder.forEach((pre) => {
              const idx = group.findIndex(({ prefix }) => prefix === pre);
              if (idx !== -1) {
                groupSorted.push(group[idx]?.item);
                group.splice(idx, 1);
              }
            });

            // Add remaining
            groupSorted.push(...group.map(({ item }) => item));
            sorted.push(...groupSorted);
          });
        }

        // Pad with nulls to maintain 53 usable slots
        // TODO: Use sorted.concat(Array(Math.max(53 - sorted.length, 0)).fill(null))
        while (sorted.length < 54) {
          sorted.push(null);
        }

        // Reconstruct with slot 0 as null
        return { ...cell, slots: [null, ...sorted] };
      })
    );
  };

  const clearSlot = (cellId: number, slotIndex: number) => {
    saveToHistory();

    // If there's a selection, clear all selected items
    if (selectedSlots.length > 0) {
      setCells(
        cells.map((cell) => {
          const newSlots = [...cell.slots];
          // Remove all selected items from this cell
          const slotsToRemove = selectedSlots
            .filter((s) => s.cellId === cell.id)
            .map((s) => s.slotIndex)
            .sort((a, b) => b - a); // Sort descending to remove from end first

          // TODO: This could be a newSlots.filter() followed by padding with null
          slotsToRemove.forEach((idx) => {
            newSlots.splice(idx, 1);
            newSlots.push(null);
          });

          return { ...cell, slots: newSlots };
        })
      );

      // Clear the selection
      setSelectedSlots([]);
      setLastSelectedSlot(null);
    } else {
      // Single item removal
      setCells(
        cells.map((cell) => {
          if (cell.id === cellId) {
            const newSlots = [...cell.slots];
            // Remove the item at the slot index
            newSlots.splice(slotIndex, 1);
            // Add null at the end to maintain 54 slots
            newSlots.push(null);
            return { ...cell, slots: newSlots };
          }
          return cell;
        })
      );
    }
  };





  // Cell drag handlers
  function handleCellDragStart(
    e: React.DragEvent<HTMLDivElement>,
    cellId: number
  ) {
    if (!(e.target instanceof HTMLElement))
      throw Error("Target isn't an HTMLElement");

    const isFromHeader = e.target.closest(".cell-drag-handle") !== null;
    if (!isFromHeader) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    setDraggedCell(cellId);
    e.currentTarget.classList.add("dragging-cell");
    e.dataTransfer.effectAllowed = "move";
  }

  const handleCellDragEnd = (e: React.DragEvent<HTMLDivElement>) => {
    e.currentTarget.classList.remove("dragging-cell");
    setDraggedCell(null);
    setDragOverCell(null);
  };

  const handleCellDragOver = (
    e: React.DragEvent<HTMLDivElement>,
    cellId: number
  ) => {
    // Skip if not dragging a cell
    if (!draggedCell) return;

    e.preventDefault();
    e.stopPropagation(); // Prevent bubbling from child elements

    // Update state only if dragging over a different cell
    if (draggedCell !== cellId && dragOverCell !== cellId) {
      setDragOverCell(cellId);
    }
  };

  const handleCellDragLeave = (_: unknown, cellId: number) => {
    // Skip if not dragging a cell
    if (!draggedCell) return;

    // Clear drag over state
    if (dragOverCell === cellId) {
      setDragOverCell(null);
    }
  };

  const handleCellDrop = (
    e: React.DragEvent<HTMLDivElement>,
    targetCellId: number
  ) => {
    e.preventDefault();
    setDragOverCell(null);

    // If dragging a cell (reordering cells)
    if (draggedCell && draggedCell !== targetCellId) {
      const result = cells.entries().find(([_, c]) => c.id === draggedCell);
      if (result == null) throw Error("Dragged cell has an unknown id");
      const [draggedIndex, cellToMove] = result;
      const targetIndex = cells.findIndex((c) => c.id === targetCellId);
      // TODO: Should probably check whether targetIndex != -1

      // TODO: Use saveToHistory()
      // Clone cells efficiently using structured clone or simple spread
      const cellsSnapshot = cells.map((cell) => ({
        ...cell,
        slots: [...cell.slots],
      }));
      const newHistory = [...history, cellsSnapshot];
      if (newHistory.length > 10) {
        newHistory.shift();
      }
      setHistory(newHistory);

      const newCells = [...cells];
      newCells.splice(draggedIndex, 1);
      newCells.splice(targetIndex, 0, cellToMove);

      setCells(newCells);
      setDraggedCell(null);
      return;
    }

    // If dragging an item (from catalogue or slot), add it to the end of the cell
    if (draggedItem || draggedSlot) {
      // Find first empty slot in the cell (starting from slot 1 to skip reserved slot 0)
      const targetCell = cells.find((c) => c.id === targetCellId);
      if (targetCell == null) throw Error("Target cell has an unknown id");

      // TODO: Use entries() and find()
      let firstEmptySlotIndex = -1;
      for (let i = 1; i < targetCell.slots.length; i++) {
        if (targetCell.slots[i] === null) {
          firstEmptySlotIndex = i;
          break;
        }
      }

      // If no empty slot, use the last slot (will push items out)
      const dropSlotIndex =
        firstEmptySlotIndex !== -1
          ? firstEmptySlotIndex
          : targetCell.slots.length - 1;

      // Delegate to handleItemDrop
      handleItemDrop(e, targetCellId, dropSlotIndex);
    }

    setDraggedCell(null);
  };



  return (
    <div className="flex h-screen bg-stone-800 text-stone-100">
      {loading ? (
        <div className="flex items-center justify-center w-full">
          <div className="text-amber-400 text-xl">Loading items...</div>
        </div>
      ) : (
        <>
          {/* Catalogue Sidebar */}
          <div
            style={{ width: `${catalogueWidth}px` }}
            className="bg-stone-900 flex flex-col"
          >
            <div className="p-4 border-b-2 border-stone-700">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold text-amber-400">
                  Item Catalogue
                </h2>
                <div className="text-xs text-stone-400">
                  {availableItems.length} / {catalogueItems.length}
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              {availableItems.length > 0 ? (
                <div className="grid grid-cols-3 gap-2">
                  {availableItems.map((item) => (
                    <div
                      key={item.id}
                      draggable
                      onDragStart={(e) =>
                        handleItemDragStart(e, item, { type: "catalogue" })
                      }
                      onDragEnd={handleItemDragEnd}
                      className="bg-stone-800 border-2 border-stone-600 p-2 rounded cursor-grab active:cursor-grabbing hover:border-amber-600 transition-colors"
                      title={item.name}
                    >
                      <img
                        src={item.sprite}
                        alt={item.name}
                        className="w-8 h-8 mx-auto pixelated pointer-events-none"
                      />
                      <div className="text-xs text-center mt-1 truncate pointer-events-none">
                        {item.name}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center text-stone-500 mt-8">
                  <p className="text-sm">
                    {searchTerm
                      ? "No items match your search"
                      : "All items assigned!"}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Draggable Divider */}
          <div
            onMouseDown={() => setIsDraggingDivider(true)}
            className="w-1 bg-stone-700 hover:bg-amber-600 cursor-col-resize transition-colors"
            style={{ userSelect: "none" }}
          />

          {/* Main Workspace and Filter Panel Container */}
          <div className="flex-1 flex flex-col">
            {/* Filter Panel */}
            <div className="bg-stone-900 border-b-2 border-stone-700 p-4">
              <div className="flex items-center gap-4">
                {/* Move All Checkbox */}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={moveAllMode}
                    onChange={(e) => setMoveAllMode(e.target.checked)}
                    className="w-4 h-4 cursor-pointer accent-amber-500"
                  />
                  <span className="text-sm text-stone-300">Move All</span>
                </label>

                {/* Search */}
                <div className="relative flex-1">
                  <div className="absolute left-3 top-1/2 transform -translate-y-1/2 text-stone-500">
                    <SearchIcon />
                  </div>
                  <input
                    type="text"
                    placeholder="Search items..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full pl-10 pr-3 py-1.5 bg-stone-800 border border-stone-600 rounded focus:outline-none focus:border-amber-600 text-sm"
                  />
                </div>

                {/* Advanced Filters Toggle */}
                <button
                  onClick={() => setShowColorPicker(!showColorPicker)}
                  className={`px-3 py-1.5 rounded transition-colors whitespace-nowrap ${
                    showColorPicker
                      ? "bg-amber-600 text-white"
                      : "bg-stone-800 text-stone-300 hover:bg-stone-700"
                  }`}
                  title="Advanced Filters"
                >
                  Advanced Filters
                </button>

                {/* Undo Button */}
                <button
                  onClick={undo}
                  className="px-3 py-1.5 bg-stone-700 hover:bg-stone-600 rounded text-xs transition-colors whitespace-nowrap"
                  title="Undo last action"
                >
                  Undo
                </button>

                <label
                  className="px-3 py-1.5 bg-green-700 hover:bg-green-600 rounded text-xs transition-colors whitespace-nowrap cursor-pointer"
                  title="Import Palworld world (.json or .sav) to filter owned materials"
                >
                  Import World
                  <input
                    type="file"
                    accept=".sav,.json"
                    onChange={handleWorldFileImport}
                    className="hidden"
                  />
                </label>
                {ownedItemIds !== null && (
                  <button
                    onClick={() => {
                      setOwnedItemIds(null);
                      setImportedWorldName(null);
                    }}
                    className="px-3 py-1.5 bg-stone-700 hover:bg-stone-600 rounded text-xs transition-colors whitespace-nowrap"
                    title={importedWorldName ? `Filtered by ${importedWorldName} — click to show all items` : "Show all items"}
                  >
                    Show All ({ownedItemIds.size})
                  </button>
                )}

                {/* Cell Counter */}
                <div className="px-3 py-1.5 bg-stone-900 rounded text-xs text-stone-300 whitespace-nowrap">
                  Cells: {cells.length}
                </div>

                
              </div>
              {/* Advanced Filters Panel */}
              {showColorPicker && (
                <div className="mt-4 p-4 bg-stone-800 rounded">
                  <div className="flex items-center justify-between mb-3">
                    <div className="text-sm font-semibold text-amber-400">Palworld Categories</div>
                    {Object.values(selectedCategories).some(Boolean) && (
                      <button type="button" onClick={() => setSelectedCategories({})} className="px-2.5 py-1 bg-stone-700 hover:bg-stone-600 rounded text-xs text-stone-200">Clear All</button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                    {PALWORLD_CATEGORIES.map((c) => (
                      <label key={c} className="flex items-center gap-2 px-2.5 py-1.5 bg-stone-900/70 hover:bg-stone-700/70 border border-stone-700 rounded cursor-pointer select-none">
                        <input type="checkbox" checked={Boolean(selectedCategories[c])} onChange={(e) => setSelectedCategories((p) => ({ ...p, [c]: e.target.checked }))} className="w-4 h-4 cursor-pointer accent-amber-500" />
                        <span className="text-sm text-stone-200">{c}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Main Workspace */}
            <div
              className="flex-1 p-6 overflow-auto"
              onClick={handleBackgroundClick}
            >
              <div className="flex flex-wrap gap-6">
                {cells.map((cell) => {
  const isDragOverThisCell = dragOverCell === cell.id;
  const displaySlots = cell.slots;

  return (
    <div
      key={cell.id}
      className={`bg-stone-900 border-2 rounded-lg p-4 cell-container transition-all ${isDragOverThisCell ? "border-amber-500" : "border-stone-700"}`}
      draggable={false}
      onDragOver={(e) => handleCellDragOver(e, cell.id)}
      onDragLeave={(e) => handleCellDragLeave(e, cell.id)}
      onDrop={(e) => handleCellDrop(e, cell.id)}
    >
      <div
        className="flex justify-between items-center mb-3 min-w-max cell-drag-handle"
        draggable={true}
        onDragStart={(e) => handleCellDragStart(e, cell.id)}
        onDragEnd={handleCellDragEnd}
      >
        <div className="flex items-center gap-2 cursor-grab active:cursor-grabbing">
          <GripIcon />
          <span className="text-sm text-stone-400">
            {cell.slots.filter((s) => s !== null).length}/54
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={(e) => { e.stopPropagation(); sortCellByColor(cell.id); }} className="text-amber-400 hover:text-amber-300 transition-colors" title="Sort by color similarity"><ColorSortIcon /></button>
          <button onClick={(e) => { e.stopPropagation(); sortCellByNamespace(cell.id); }} className="text-blue-400 hover:text-blue-300 transition-colors" title="Sort by namespace similarity"><NamespaceSortIcon /></button>
          <button onClick={(e) => { e.stopPropagation(); sortCellByType(cell.id); }} className="text-purple-400 hover:text-purple-300 transition-colors" title="Sort by type similarity"><TypeSortIcon /></button>
          <button onClick={() => removeCell(cell.id)} className="text-red-400 hover:text-red-300 transition-colors" title="Remove cell"><XIcon /></button>
        </div>
      </div>



                      {/* 6x9 Grid (54 slots, first slot reserved) */}
                      <div
                        className="inline-grid grid-cols-9 gap-1 bg-stone-800 p-2 rounded"
                        style={draggedCell ? { pointerEvents: "none" } : {}}
                      >
                        {displaySlots.map((slot, slotIndex) => {
                          const slotKey = `${cell.id}-${slotIndex}`;
                          const isDragOver = dragOverSlot === slotKey;
                          const isSelected = selectedSlots.some(
                            (s) =>
                              s.cellId === cell.id && s.slotIndex === slotIndex
                          );
                          const isReserved = false;

                          return (
                            <div
                              key={slotIndex}
                              draggable={!isReserved && !!slot}
                              onDragStart={(e) =>
                                !isReserved &&
                                slot &&
                                handleItemDragStart(e, slot, {
                                  type: "slot",
                                  cellId: cell.id,
                                  slotIndex,
                                })
                              }
                              onDragEnd={
                                !isReserved ? handleItemDragEnd : undefined
                              }
                              onDragOver={(e) =>
                                !isReserved &&
                                handleItemDragOver(e, cell.id, slotIndex)
                              }
                              onDragLeave={
                                !isReserved ? handleItemDragLeave : undefined
                              }
                              onDrop={(e) =>
                                !isReserved &&
                                handleItemDrop(e, cell.id, slotIndex)
                              }
                              onClick={(e) => {
                                if (isReserved) return;
                                e.stopPropagation();
                                if (slot) {
                                  handleSlotClick(e, cell.id, slotIndex, slot);
                                } else {
                                  // Clicking empty slot clears selection
                                  handleBackgroundClick();
                                }
                              }}
                              className={`w-12 h-12 border rounded flex items-center justify-center transition-colors relative group ${
                                isReserved
                                  ? "bg-stone-900 border-stone-800 cursor-not-allowed opacity-50"
                                  : `${isDragOver ? "bg-stone-800 border-amber-500" : isSelected ? "bg-stone-700 border-2 border-blue-400 bg-blue-900 bg-opacity-30" : "bg-stone-700 border-stone-600 hover:border-amber-600"} ${slot ? "cursor-grab active:cursor-grabbing" : ""}`
                              }`.trim()}
                              title={
                                isReserved
                                  ? "Reserved slot"
                                  : slot
                                  ? slot.name
                                  : ""
                              }
                            >
                              {isReserved ? (
                                <div className="text-stone-700 text-xs pointer-events-none">
                                  —
                                </div>
                              ) : slot ? (
                                <>
                                  <img
                                    src={slot.sprite}
                                    alt={slot.name}
                                    className="w-10 h-10 pixelated pointer-events-none"
                                  />
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      clearSlot(cell.id, slotIndex);
                                    }}
                                    className="absolute top-0 right-0 bg-red-600 text-white rounded-bl text-xs w-4 h-4 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-10"
                                  >
                                    ×
                                  </button>
                                </>
                              ) : (
                                <div className="text-stone-600 text-xs pointer-events-none">
                                  +
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {/* Add Cell Placeholder */}
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    addCell();
                  }}
                  className="bg-stone-900 border-2 border-dashed border-stone-600 rounded-lg p-4 cursor-pointer hover:border-amber-600 hover:bg-stone-800 transition-all flex items-center justify-center"
                  style={{ width: "464px", height: "281px" }}
                  title="Add new cell"
                >
                  <div className="text-stone-500 hover:text-amber-400 transition-colors">
                    <svg
                      className="w-16 h-16"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M12 4v16m8-8H4"
                      />
                    </svg>
                  </div>
                </div>
              </div>

              {cells.length === 0 && (
                <div className="text-center text-stone-500 mt-20">
                  <p className="text-xl mb-4">No cells yet</p>
                  <p>Click the + to create your first item set</p>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
