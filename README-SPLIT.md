# RunLink Pro — Agy / Kinézet szétválasztás

- `core/engine.js`: DOM-mentes „agy” (`RunLinkEngine`, `EventTarget` eseményekkel). Tartalmazza az auth/profilkezelést, tervezőmotort, regenerációs pontszámot, FTMS parancsokat, IndexedDB naplózást és a Garmin Sync lekérést.
- `ui/adapter.js`: Vékony nézet-illesztő, amely csak az `engine` eseményeire reagál és a gombokat köti be.
- `styles.css` + `index.html`: Kinézet és nézetstruktúra. Ha átírod a CSS-t vagy átszervezed a kártyákat, az `engine` továbbra is működik.
