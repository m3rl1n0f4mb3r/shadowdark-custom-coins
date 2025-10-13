# Shadowdark Custom Coins

A Foundry VTT module that extends the Shadowdark RPG system's coin management to support additional currency types beyond the standard Gold, Silver, and Copper.

## Features

- **Extended Currency Support**: Add Electrum, Platinum, and custom coin types to your game
- **Configurable Coin Values**: Set the value of each coin type relative to Gold Pieces
- **Automatic Encumbrance**: Coin weight automatically calculated using Shadowdark's slot-based system (first 100 coins free, then 1 slot per 100 coins)
- **Replaces Native Coin Tracking**: Takes over Shadowdark's coin management for enhanced functionality
- **Smart Migration**: Automatically migrates existing coins from the native system

## Screenshots

### Character Sheet Integration
![Character Sheet with Custom Coins](screenshots/character-sheet-coins.png)

*The Inventory tab showing multiple coin types with automatic value calculation and encumbrance tracking*

### Coin Type Configuration
![Configure Coin Types Dialog](screenshots/configure-coin-types.png)

*Game Settings dialog for managing coin types, values, and custom currencies*

## Installation

Install using the module manifest URL in Foundry VTT:

```
https://github.com/m3rl1n0f4mb3r/shadowdark-custom-coins/releases/latest/download/module.json
```

1. In Foundry VTT, go to "Add-on Modules" → "Install Module"
2. Paste the manifest URL into the "Manifest URL" field
3. Click "Install"
4. Enable the module in your world under "Manage Modules"

## Usage

### Managing Coins

Character sheets will display inputs for all enabled coin types. The module automatically calculates total value in Gold Pieces and inventory slots used.

### Configuring Coin Types

As GM, customize available coin types in Game Settings → Module Settings → "Shadowdark Custom Coins" → "Configure Coin Types"

#### Default Coin Types

- **Platinum (PP)**: 5 gp
- **Gold (GP)**: 1 gp
- **Electrum (EP)**: 0.5 gp
- **Silver (SP)**: 0.1 gp
- **Copper (CP)**: 0.01 gp

### Adding Custom Currencies

Click "Add Custom Coin Type" in the configuration menu to set:
- **Abbreviation**: Short code (e.g., "DP")
- **Full Name**: Display name (e.g., "Dragon Pieces")
- **Value**: Worth in Gold Pieces
- **Order**: Display position

### Adjusting Coins Per Slot

Change the default 100 coins per slot in Game Settings → Module Settings → "Coins Per Slot"

## Compatibility

- **Foundry VTT**: Minimum v13, tested on v13.350
- **Shadowdark RPG**: Minimum v3.6.0

**Important**: This module replaces native Shadowdark coin tracking. Other modules or features that interact with `system.coins` may not work correctly.

## Debug Tools

With a token selected, open the browser console (F12) and run:

```javascript
inspectCoinWeight()
```

## Support

- **GitHub Issues**: https://github.com/m3rl1n0f4mb3r/shadowdark-custom-coins/issues
- **Discord**: m3rl1n0f4mb3r

## Credits

**Module Developer**: Merle Corey (m3rl1n0f4mb3r)

**Shadowdark RPG**: Created by Kelsey Dionne at [The Arcane Library](https://www.thearcanelibrary.com/)

## License

This Foundry VTT module is licensed under the [MIT License](./LICENSE).

This work is licensed under Foundry Virtual Tabletop [EULA - Limited License Agreement for Module Development](https://foundryvtt.com/article/license/).

---

**Version 1.0.0** - Initial Release