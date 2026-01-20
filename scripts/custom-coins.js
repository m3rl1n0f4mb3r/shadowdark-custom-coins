/**
 * Shadowdark Custom Coins Module
 * Extends the coin system to support additional currency types
 * Uses a virtual "Coin Weight" item to track encumbrance
 */

class CustomCoins {
  static ID = "shadowdark-custom-coins";

  static FLAGS = {
    COINS: "coins",
    IS_COIN_WEIGHT: "isCoinWeight",
  };

  // Default coin types - users can customize these
  static DEFAULT_COIN_TYPES = {
    pp: {
      label: "Platinum",
      abbreviation: "PP",
      value: 5,
      enabled: true,
      order: 1,
    },
    gp: {
      label: "Gold",
      abbreviation: "GP",
      value: 1,
      enabled: true,
      order: 2,
    },
    ep: {
      label: "Electrum",
      abbreviation: "EP",
      value: 0.5,
      enabled: true,
      order: 3,
    },
    sp: {
      label: "Silver",
      abbreviation: "SP",
      value: 0.1,
      enabled: true,
      order: 4,
    },
    cp: {
      label: "Copper",
      abbreviation: "CP",
      value: 0.01,
      enabled: true,
      order: 5,
    },
  };

  static log(force, ...args) {
    const shouldLog =
      force ||
      game.modules.get("_dev-mode")?.api?.getPackageDebugValue(this.ID);

    if (shouldLog) {
      console.log(this.ID, "|", ...args);
    }
  }

  /**
   * Check if an actor is an item-piles actor (loot pile, merchant, etc.)
   * Item-piles actors should use native coin storage to allow item-piles to manage currency distribution.
   */
  static isItemPilesActor(actor) {
    return !!actor.getFlag("item-piles", "data");
  }

  static initialize() {
    this.log(false, "Initializing Custom Coins");

    // Register module settings
    this.registerSettings();

    // Hook into character sheet rendering
    Hooks.on("renderActorSheet", this.onRenderActorSheet.bind(this));

    // Hook into item deletion to prevent deletion of coin weight item
    Hooks.on("preDeleteItem", this.onPreDeleteItem.bind(this));

    // Hook into actor updates to intercept system.coins changes (e.g., from selling items)
    Hooks.on("preUpdateActor", this.onPreUpdateActor.bind(this));
  }

  /**
   * Intercept updates to system.coins and redirect them to our flag storage.
   * This handles cases where external code (like selling gems/treasure) writes
   * directly to system.coins instead of using our custom coin system.
   */
  static onPreUpdateActor(actor, updateData, options, userId) {
    if (actor.type !== "Player") return;

    // Skip item-piles actors - they should use native coin storage
    if (this.isItemPilesActor(actor)) return;

    // Check if system.coins is being updated
    const coinsUpdate = updateData.system?.coins;
    if (!coinsUpdate) return;

    this.log(false, "Intercepted system.coins update:", coinsUpdate);

    // Get current coin values from our flags (what we're tracking)
    const currentCoins = this.getActorCoins(actor);

    // Calculate what's being added for each coin type
    // Since we keep system.coins at 0, any non-zero value is new coins being added
    const coinTypes = ["gp", "sp", "cp"];
    const additions = {};
    let hasAdditions = false;

    for (const type of coinTypes) {
      if (coinsUpdate[type] !== undefined && coinsUpdate[type] > 0) {
        additions[type] = coinsUpdate[type];
        hasAdditions = true;
        this.log(false, `Detected ${coinsUpdate[type]} ${type} being added`);
      }
    }

    if (hasAdditions) {
      // Schedule the flag updates for after this update completes
      // We use setTimeout to avoid modifying the actor during the preUpdate hook
      setTimeout(async () => {
        for (const [type, amount] of Object.entries(additions)) {
          const newValue = (currentCoins[type] || 0) + amount;
          await actor.setFlag(this.ID, `coins.${type}`, newValue);
          this.log(false, `Updated ${type} flag: ${currentCoins[type] || 0} + ${amount} = ${newValue}`);
        }

        // Sync the coin weight item
        await this.syncCoinWeightItem(actor);

        // Re-render any open sheets for this actor
        Object.values(ui.windows).forEach((app) => {
          if (app.actor?.id === actor.id) {
            app.render();
          }
        });

        this.log(true, `Redirected coin sale to custom coins for ${actor.name}`);
      }, 0);

      // Zero out the system.coins update to prevent native coin tracking
      // This modifies updateData in place, which affects the actual update
      updateData.system.coins = { gp: 0, sp: 0, cp: 0 };
    }
  }

  static async ready() {
    // Migrate existing coins from system.coins to flags (one-time migration)
    // Skip item-piles actors - they should use native coin storage
    for (const actor of game.actors.filter(
      (a) => a.type === "Player" && !this.isItemPilesActor(a)
    )) {
      await this.migrateCoinStorage(actor);
      await this.syncCoinWeightItem(actor);
    }

    // Add debug commands
    window.inspectCoinWeight = () => {
      const controlled = canvas.tokens.controlled[0];
      if (!controlled) {
        console.log("Select a token first");
        return;
      }

      const actor = controlled.actor;
      console.log("=== Coin Weight Debug ===");
      console.log("Actor:", actor.name);
      console.log("All Coins:", actor.system.coins);

      const coins = CustomCoins.getActorCoins(actor);
      const totalCoins = Object.values(coins).reduce(
        (sum, count) => sum + count,
        0
      );

      console.log("Total coin count:", totalCoins);

      const coinSlots = CustomCoins.calculateCoinSlots(coins);
      console.log("Calculated coin slots:", coinSlots);
      console.log("(First 100 coins free, then 1 slot per 100)");

      const coinItem = actor.items.find((i) =>
        i.getFlag(CustomCoins.ID, CustomCoins.FLAGS.IS_COIN_WEIGHT)
      );
      console.log("Coin weight item:", coinItem);
      if (coinItem) {
        console.log("  Name:", coinItem.name);
        console.log("  Type:", coinItem.type);
        console.log("  Slots:", coinItem.system.slots);
        console.log("  Quantity:", coinItem.system.quantity);
      }

      console.log(
        "Note: This module now tracks ALL coin weight (GP, SP, CP, PP, EP, custom)"
      );
      console.log(
        "      Shadowdark's native coin slot calculation is effectively disabled"
      );

      return { actor, coins, totalCoins, coinSlots, coinItem };
    };

    this.log(true, "Custom Coins module ready");
    this.log(true, "Debug command: inspectCoinWeight()");
  }

  static async migrateCoinStorage(actor) {
    // Skip item-piles actors - they should use native coin storage
    if (this.isItemPilesActor(actor)) return;

    const coinTypes = this.getCoinTypes();
    const clearCoins = {};

    // Check if we have any native coins to migrate
    const hasNativeCoins = Object.keys(coinTypes).some(
      (type) => (actor.system.coins?.[type] || 0) > 0
    );

    if (!hasNativeCoins) return;

    // Check if Coin Weight item exists
    const coinWeightItem = actor.items.find((i) =>
      i.getFlag(this.ID, this.FLAGS.IS_COIN_WEIGHT)
    );

    // Check if we have existing flag values
    const hasExistingFlags = Object.keys(coinTypes).some(
      (type) => (actor.getFlag(this.ID, `coins.${type}`) || 0) > 0
    );

    // If there are flag values but NO Coin Weight item, the user probably
    // disabled the module and sold the item. In this case, the native coins
    // represent the same value, so we REPLACE flags (clear old, set new)
    // to avoid double-counting.
    const shouldReplace = hasExistingFlags && !coinWeightItem;

    if (shouldReplace) {
      this.log(
        true,
        `Detected sold Coin Weight item for ${actor.name} - replacing flag values with native coins`
      );
      // Clear all existing flag values first
      for (const type of Object.keys(coinTypes)) {
        await actor.unsetFlag(this.ID, `coins.${type}`);
      }
    }

    // Migrate native coins to flags
    for (const type of Object.keys(coinTypes)) {
      const systemValue = actor.system.coins?.[type];

      if (systemValue && systemValue > 0) {
        if (shouldReplace) {
          // Set directly (flags were cleared above)
          await actor.setFlag(this.ID, `coins.${type}`, systemValue);
          this.log(true, `Set ${type} for ${actor.name}: ${systemValue}`);
        } else {
          // Add to existing flag value
          const currentFlagValue = actor.getFlag(this.ID, `coins.${type}`) || 0;
          const newValue = currentFlagValue + systemValue;
          await actor.setFlag(this.ID, `coins.${type}`, newValue);
          this.log(
            true,
            `Migrated ${type} for ${actor.name}: ${systemValue} (total now: ${newValue})`
          );
        }

        // Mark this coin type to be cleared from system.coins
        clearCoins[`system.coins.${type}`] = 0;
      }
    }

    // Clear the native system.coins to prevent double-counting
    if (Object.keys(clearCoins).length > 0) {
      await actor.update(clearCoins);
      this.log(true, `Cleared native coins for ${actor.name}`);
    }
  }

  static async syncCoinWeightItem(actor) {
    if (actor.type !== "Player") return;

    // Skip item-piles actors - they should use native coin storage
    if (this.isItemPilesActor(actor)) return;

    // Calculate slots for ALL coins (including GP, SP, CP)
    // We need to track everything because we need to apply the 100 free coins
    // across ALL coin types, not just the native ones
    const coins = this.getActorCoins(actor);
    const coinSlots = this.calculateCoinSlots(coins);

    // Calculate item cost for reverse migration
    // Native coins (gp, sp, cp) are stored directly
    // Extended coins (pp, ep, custom) are converted to GP equivalent
    const itemCost = this.calculateItemCost(coins);

    // Find existing coin weight item
    let coinItem = actor.items.find((i) =>
      i.getFlag(this.ID, this.FLAGS.IS_COIN_WEIGHT)
    );

    // Build the update data for slots and cost
    const updateData = {
      "system.slots.slots_used": coinSlots,
      "system.slots.per_slot": 1,
      "system.slots.free_carry": 0,
      "system.cost.gp": itemCost.gp,
      "system.cost.sp": itemCost.sp,
      "system.cost.cp": itemCost.cp,
    };

    if (coinItem) {
      // Check if anything changed before updating
      const currentSlots = coinItem.system.slots?.slots_used || 0;
      const currentCostGp = coinItem.system.cost?.gp || 0;
      const currentCostSp = coinItem.system.cost?.sp || 0;
      const currentCostCp = coinItem.system.cost?.cp || 0;

      if (
        currentSlots !== coinSlots ||
        currentCostGp !== itemCost.gp ||
        currentCostSp !== itemCost.sp ||
        currentCostCp !== itemCost.cp
      ) {
        await coinItem.update(updateData);
        this.log(
          false,
          `Updated coin weight item for ${actor.name}: ${coinSlots} slots, cost: ${itemCost.gp}gp ${itemCost.sp}sp ${itemCost.cp}cp`
        );
      }
    } else if (coinSlots > 0 || itemCost.gp > 0 || itemCost.sp > 0 || itemCost.cp > 0) {
      // Create new coin weight item only if there are coins
      const itemData = {
        name: "💰 Coin Weight",
        type: "Basic",
        system: {
          slots: {
            slots_used: coinSlots,
            per_slot: 1,
            free_carry: 0,
          },
          cost: {
            gp: itemCost.gp,
            sp: itemCost.sp,
            cp: itemCost.cp,
          },
          quantity: 1,
          description:
            "Automatically managed by Custom Coins module. Represents weight of ALL coins (GP, SP, CP, PP, EP, custom). The first 100 coins are free, then each additional 100 coins takes 1 slot. If you disable the module, you can sell this item to recover your coins. Do not delete while module is active.",
          equipped: false,
          stashed: false,
          isPhysical: true,
          canBeEquipped: false,
          treasure: true,
        },
        flags: {
          [this.ID]: {
            [this.FLAGS.IS_COIN_WEIGHT]: true,
          },
        },
      };

      await actor.createEmbeddedDocuments("Item", [itemData]);
      this.log(
        true,
        `Created coin weight item for ${actor.name}: ${coinSlots} slots, cost: ${itemCost.gp}gp ${itemCost.sp}sp ${itemCost.cp}cp`
      );
    }
  }

  /**
   * Calculate the item cost to store on the Coin Weight item.
   * Native coins (gp, sp, cp) are stored directly.
   * Extended coins (pp, ep, custom) are converted to GP equivalent,
   * with fractional values properly converted to SP and CP.
   */
  static calculateItemCost(coins) {
    const coinTypes = this.getCoinTypes();

    // Start with native coins
    let gp = coins.gp || 0;
    let sp = coins.sp || 0;
    let cp = coins.cp || 0;

    // Convert non-native coins to GP equivalent
    let additionalGpValue = 0;
    for (const [type, count] of Object.entries(coins)) {
      if (["gp", "sp", "cp"].includes(type)) continue;
      if (!coinTypes[type] || count <= 0) continue;

      additionalGpValue += count * coinTypes[type].value;
    }

    // Convert the additional GP value, handling fractions
    // 1 GP = 10 SP, 1 SP = 10 CP
    const additionalGp = Math.floor(additionalGpValue);
    const remainingAfterGp = additionalGpValue - additionalGp;

    const additionalSp = Math.floor(remainingAfterGp * 10);
    const remainingAfterSp = (remainingAfterGp * 10) - additionalSp;

    const additionalCp = Math.round(remainingAfterSp * 10);

    gp += additionalGp;
    sp += additionalSp;
    cp += additionalCp;

    return { gp, sp, cp };
  }

  static onPreDeleteItem(item, options, userId) {
    // Prevent manual deletion of coin weight item
    if (item.getFlag(CustomCoins.ID, CustomCoins.FLAGS.IS_COIN_WEIGHT)) {
      ui.notifications.warn(
        "Cannot delete the Coin Weight item. It is managed automatically by the Custom Coins module."
      );
      return false; // Cancel the deletion
    }
  }

  static registerSettings() {
    // Coins per slot setting
    game.settings.register(this.ID, "coinsPerSlot", {
      name: "Coins Per Slot",
      hint: "Number of coins that fit in one inventory slot",
      scope: "world",
      config: true,
      type: Number,
      default: 100,
      onChange: async () => {
        // Resync all coin weight items
        for (const actor of game.actors.filter((a) => a.type === "Player")) {
          await CustomCoins.syncCoinWeightItem(actor);
        }

        // Re-render all open actor sheets
        Object.values(ui.windows).forEach((app) => {
          if (
            app.constructor.name.includes("ActorSheet") &&
            app.actor?.type === "Player"
          ) {
            app.render();
          }
        });
      },
    });

    // Custom coin types configuration
    game.settings.register(this.ID, "coinTypes", {
      name: "Coin Types Configuration",
      hint: "Configure custom coin types and their values",
      scope: "world",
      config: false,
      type: Object,
      default: this.DEFAULT_COIN_TYPES,
    });

    // Register menu for coin configuration
    game.settings.registerMenu(this.ID, "coinTypesMenu", {
      name: "Configure Coin Types",
      label: "Coin Types",
      hint: "Add, edit, or remove coin types",
      icon: "fas fa-coins",
      type: CoinTypesConfig,
      restricted: true,
    });
  }

  static getCoinTypes() {
    return game.settings.get(this.ID, "coinTypes");
  }

  static getEnabledCoinTypes() {
    const allTypes = this.getCoinTypes();
    return Object.entries(allTypes)
      .filter(([_, config]) => config.enabled)
      .sort(([_, a], [__, b]) => a.order - b.order);
  }

  static onRenderActorSheet(sheet, html, data) {
    if (sheet.actor.type !== "Player") return;

    this.log(false, "Rendering actor sheet for", sheet.actor.name);

    // Check if we've already enhanced this sheet render
    if (html.find(".alt-coin-enhanced").length) {
      this.log(false, "Sheet already enhanced, skipping");
      return;
    }

    // Find the existing coin inputs
    const gpInput = html.find('[name="system.coins.gp"]').first();
    const spInput = html.find('[name="system.coins.sp"]').first();
    const cpInput = html.find('[name="system.coins.cp"]').first();

    if (!gpInput.length && !spInput.length && !cpInput.length) {
      this.log(true, "Could not find any coin inputs in sheet");
      return;
    }

    // Mark this sheet as enhanced
    html.addClass("alt-coin-enhanced");

    this.log(false, "Enhancing coin inputs...");

    // Inject our custom coin inputs
    this.enhanceCoinInputs(sheet.actor, html, gpInput, spInput, cpInput);

    // Hide native coin slots display
    this.hideNativeCoinSlots(html);

    // Hide the coin weight item from the inventory list
    this.hideCoinWeightItem(sheet.actor, html);
  }

  static hideCoinWeightItem(actor, html) {
    // Find the coin weight item in the inventory
    const coinItem = actor.items.find((i) =>
      i.getFlag(this.ID, this.FLAGS.IS_COIN_WEIGHT)
    );

    if (coinItem) {
      // Try multiple selectors to hide it
      const itemElement = html.find(`.item[data-item-id="${coinItem.id}"]`);
      if (itemElement.length) {
        itemElement.hide();
        this.log(false, "Hid coin weight item from sheet");
      } else {
        // Try alternative selector
        html.find(`[data-item-id="${coinItem.id}"]`).closest(".item").hide();
        this.log(false, "Hid coin weight item using alternative selector");
      }
    }
  }

  static hideNativeCoinSlots(html) {
    // Find the SLOTS box SD-grid and hide the "Coins" row
    // The structure has div elements for values and text nodes for labels

    html.find(".SD-box .SD-grid.small").each((i, grid) => {
      const $grid = $(grid);

      // Get all child nodes (including text nodes)
      const nodes = grid.childNodes;

      // Look for the "Coins" text node
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];

        // Check if this is a text node containing "Coins"
        if (
          node.nodeType === Node.TEXT_NODE &&
          node.textContent.trim() === "Coins"
        ) {
          // Hide the text node by wrapping it in a span and hiding that
          const $wrapper = $('<span style="display: none;"></span>');
          $(node).wrap($wrapper);

          // Hide the preceding div (the value)
          if (i > 0 && nodes[i - 1].nodeType === Node.ELEMENT_NODE) {
            $(nodes[i - 1]).hide();
          }

          this.log(false, "Hid native coins slot display");
          break;
        }
      }
    });
  }

  static enhanceCoinInputs(actor, html, gpInput, spInput, cpInput) {
    // Get current coin data
    const coins = this.getActorCoins(actor);
    const enabledTypes = this.getEnabledCoinTypes();

    this.log(false, "Enabled coin types:", enabledTypes);

    // Store references to the native inputs (we'll keep them but hide them)
    const nativeInputs = {
      gp: html.find('[name="system.coins.gp"]'),
      sp: html.find('[name="system.coins.sp"]'),
      cp: html.find('[name="system.coins.cp"]'),
    };

    // Hide all native coin input containers
    nativeInputs.gp.parent().hide();
    nativeInputs.sp.parent().hide();
    nativeInputs.cp.parent().hide();

    // CRITICAL: Disable the inputs so they're not submitted with form
    nativeInputs.gp.prop("disabled", true);
    nativeInputs.sp.prop("disabled", true);
    nativeInputs.cp.prop("disabled", true);

    // Create a new container for ALL coins
    const newCoinSection = $('<div class="alt-coins-section"></div>');

    // Create inputs for all enabled coin types in order
    enabledTypes.forEach(([typeKey, config]) => {
      const rawValue = coins[typeKey] || 0;
      // Use empty string for 0 so placeholder shows instead of "0"
      const displayValue = rawValue > 0 ? rawValue : "";
      const isNative = ["gp", "sp", "cp"].includes(typeKey);

      // Create a new container matching Shadowdark's structure
      const newContainer = $('<div class="form-group alt-coin-group"></div>');

      // Use a different name for our visible inputs to avoid conflicts
      const input = $(`<input
        type="number"
        name="alt-coin-${typeKey}"
        value="${displayValue}"
        min="0"
        data-dtype="Number"
        data-coin-type="${typeKey}"
        data-is-native="${isNative}"
        class="alt-coin-input"
        placeholder="0"
      />`);
      const label = $(`<label>${config.abbreviation}</label>`);

      newContainer.append(input);
      newContainer.append(label);
      newCoinSection.append(newContainer);

      // Bind input event - update summary in real-time only
      input.on("input", (event) => {
        // Update the summary in real-time
        setTimeout(() => this.updateCoinSummary(html, actor), 50);
      });

      // Bind change event - update actor flags directly for ALL coin types
      input.on("change", async (event) => {
        const newValue = parseInt($(event.currentTarget).val()) || 0;
        this.log(false, `${typeKey} changed to:`, newValue);

        // Store in our flag instead of system.coins to avoid native weight calculation
        await actor.setFlag(this.ID, `coins.${typeKey}`, newValue);

        // Manually trigger coin weight sync since we're not using onUpdateActor anymore
        await this.syncCoinWeightItem(actor);

        // Update the summary
        this.updateCoinSummary(html, actor);
      });
    });

    // Add summary display
    const total = this.calculateTotalValue(coins);
    const slotsUsed = this.calculateCoinSlots(coins);

    const summary = $(`
      <div class="alt-coin-summary">
        <div class="coin-total">Total: ${total.toFixed(2)} gp</div>
        <div class="coin-slots">Slots: ${slotsUsed}</div>
      </div>
    `);

    newCoinSection.append(summary);

    // Insert the new section after the first hidden native input
    gpInput.parent().after(newCoinSection);
  }

  static updateCoinSummary(html, actor) {
    const coins = this.getActorCoins(actor);
    const total = this.calculateTotalValue(coins);
    const slotsUsed = this.calculateCoinSlots(coins);

    html.find(".coin-total").text(`Total: ${total.toFixed(2)} gp`);
    html.find(".coin-slots").text(`Slots: ${slotsUsed}`);

    this.log(false, "Summary updated - Total:", total, "Slots:", slotsUsed);
  }

  static getActorCoins(actor) {
    const coins = {};
    const coinTypes = this.getCoinTypes();

    Object.keys(coinTypes).forEach((type) => {
      // Read from our flag storage instead of system.coins
      const value = actor.getFlag(this.ID, `coins.${type}`);
      // Handle cases where the value might be an array or other weird data
      if (Array.isArray(value)) {
        coins[type] = 0; // Reset arrays to 0
      } else if (typeof value === "number") {
        coins[type] = value;
      } else {
        coins[type] = parseInt(value) || 0;
      }
    });

    return coins;
  }

  static calculateTotalValue(coins) {
    let total = 0;
    const coinTypes = this.getCoinTypes();

    Object.entries(coins).forEach(([type, count]) => {
      if (coinTypes[type]) {
        total += count * coinTypes[type].value;
      }
    });
    return total;
  }

  static calculateCoinSlots(coins) {
    const coinsPerSlot = game.settings.get(this.ID, "coinsPerSlot");
    const totalCoins = Object.values(coins).reduce(
      (sum, count) => sum + count,
      0
    );

    // Match Shadowdark's native calculation:
    // First 100 coins are free, then every 100 coins takes 1 slot
    const freeCoins = coinsPerSlot; // Using coinsPerSlot as the free amount
    if (totalCoins > freeCoins) {
      return Math.ceil((totalCoins - freeCoins) / coinsPerSlot);
    }

    return 0;
  }
}

// Configuration form for coin types
class CoinTypesConfig extends FormApplication {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: "coin-types-config",
      title: "Configure Coin Types",
      template: `modules/${CustomCoins.ID}/templates/coin-types-config.hbs`,
      width: 600,
      height: "auto",
      closeOnSubmit: true,
      classes: ["shadowdark", "coin-types-config"],
    });
  }

  getData() {
    const coinTypes = game.settings.get(CustomCoins.ID, "coinTypes");

    return {
      coinTypes: Object.entries(coinTypes)
        .map(([key, config]) => ({
          key,
          ...config,
        }))
        .sort((a, b) => a.order - b.order),
    };
  }

  activateListeners(html) {
    super.activateListeners(html);

    html.find(".add-coin-type").click(this._onAddCoinType.bind(this));
    html.find(".delete-coin-type").click(this._onDeleteCoinType.bind(this));
  }

  async _onAddCoinType(event) {
    event.preventDefault();

    const coinTypes = game.settings.get(CustomCoins.ID, "coinTypes");
    const newKey = `custom${Date.now()}`;

    coinTypes[newKey] = {
      label: "New Coin",
      abbreviation: "NC",
      value: 1,
      enabled: true,
      order: Object.keys(coinTypes).length + 1,
    };

    await game.settings.set(CustomCoins.ID, "coinTypes", coinTypes);
    this.render();
  }

  async _onDeleteCoinType(event) {
    event.preventDefault();
    const key = $(event.currentTarget).data("key");

    const coinTypes = game.settings.get(CustomCoins.ID, "coinTypes");
    delete coinTypes[key];

    await game.settings.set(CustomCoins.ID, "coinTypes", coinTypes);
    this.render();
  }

  async _updateObject(event, formData) {
    const coinTypes = {};

    // Parse the form data
    for (const [key, value] of Object.entries(formData)) {
      const match = key.match(/^([^.]+)\.(.+)$/);
      if (match) {
        const [_, coinKey, field] = match;
        if (!coinTypes[coinKey]) {
          coinTypes[coinKey] = {};
        }

        if (field === "enabled") {
          coinTypes[coinKey][field] = value === "true" || value === true;
        } else if (field === "value" || field === "order") {
          coinTypes[coinKey][field] = parseFloat(value);
        } else {
          coinTypes[coinKey][field] = value;
        }
      }
    }

    await game.settings.set(CustomCoins.ID, "coinTypes", coinTypes);

    // Resync all coin weight items
    for (const actor of game.actors.filter((a) => a.type === "Player")) {
      await CustomCoins.syncCoinWeightItem(actor);
    }

    // Refresh all open character sheets
    Object.values(ui.windows).forEach((app) => {
      if (app.constructor.name.includes("ActorSheet")) {
        app.render();
      }
    });
  }
}

// Initialize the module when Foundry is ready
Hooks.once("init", () => {
  CustomCoins.initialize();
});

Hooks.once("ready", () => {
  CustomCoins.ready();
});