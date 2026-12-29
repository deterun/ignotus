// ============================================================
//  biomass.js — «неметалломасса» (живой яридий), система очков
//
//  Подключение: в конце scripts/main.js добавить строку
//      try { require("biomass"); } catch (e) { Log.err("[biomass] " + e); }
//
//  Блоки (имена с префиксом мода), делаются в hjson:
//      ignotus-bio-heart   4x4, update: true
//      ignotus-bio-embryo  2x2, update: true
//      ignotus-bio-cell    1x1, update: true    (активный край сети)
//      ignotus-bio-dead    1x1, update НЕ нужен (застывшая стена, но у блока
//                          должна быть постройка: type Wall / destructible)
//  Любые другие блоки (заводы, турели...) перечисляются в STRUCTS ниже.
//  Скрипт только ставит их по имени, как они работают — решает hjson.
//
//  Как это работает:
//   * Масса «ест» тепло. Клетка рядом с горячим тайлом (разлом) или
//     горячим блоком даёт очки каждую секунду.
//   * Очки делятся на два запаса: на рост (клетки) и на постройки
//     (заводы, турели, зародыши сердец). Запасы сохраняются с картой.
//   * Рост: активная клетка (край сети) тратит очки и занимает соседний
//     тайл; направление смещено к теплу. Без очков рост стоит.
//   * Постройки из STRUCTS ставятся рядом с краем сети, когда хватает
//     очков и не достигнут их лимит.
//   * Клетка без свободных соседей застывает (bio-dead) и просыпается,
//     если ей нанесли урон, рядом освободилось место или появилась
//     чужая постройка.
//   * Активные клетки разъедают чужие постройки рядом.
//   * Зародыш за очки превращается в сердце.
// ============================================================
(function () {
    "use strict";

    // ===== НАСТРОЙКИ =====
    var CFG = {
        debug: false,            // true: раз в скан писать в лог очки и статистику

        // --- очки ---
        startPoints: 10,         // стартовый запас (и на рост, и на постройки)
        baseIncome: 0.3,         // очков в секунду без тепла
        heatIncome: 10.0,        // очков в секунду за каждую «питающуюся» клетку
        feedRadius: 2,           // тайлов: клетка так близко к теплу питается
        buildShare: 0.4,         // доля дохода на постройки (остальное на рост)
        maxPoints: 500,          // потолок каждого запаса (не меньше самой дорогой цены!)

        // --- рост ---
        cellCost: 1,             // цена одной клетки
        growInterval: 2,         // тиков между порциями роста (60 тиков = 1 с)
        growPerStep: 6,          // максимум клеток за порцию
        heatSeek: 0.75,          // шанс выбрать тайл ближе к теплу (иначе случайный)
        maxCells: 150000,        // потолок числа построек массы (защита от лагов)

        // --- сердца ---
        embryoCost: 400,         // цена зародыша
        heartCost: 180,          // цена превращения зародыша в сердце
        maxHearts: 6,            // сердца + зародыши вместе
        embryoMinDist: 17,       // расстояние зародыша от сердца (тайлы)
        embryoMaxDist: 160,

        // --- прочее ---
        regenInterval: 30,       // каждая клетка лечится раз в столько тиков
        regenPercent: 0.02,      // доля максимального HP за одно лечение
        wakeChance: 0.05,        // шанс проверки «пора проснуться» у застывшей клетки
        corrodeDamage: 150,      // урон чужой постройке рядом за срабатывание
        corrodeWithoutPoints: true, // false: разъедать только когда есть очки на рост
        chillDuration: 300,      // сколько тиков держится метка охлаждения
        chillBonusDamage: 6,     // доп. урон мимо брони за попадание холодом
        scanInterval: 600        // как часто искать постройки и тепло (тики)
    };

    // Постройки за очки. Порядок = приоритет. Меняйте имена на свои блоки.
    //   name         имя блока с префиксом мода
    //   cost         цена из запаса на постройки
    //   max          сколько таких блоков максимум на карту
    //   minDistSame  минимум тайлов между такими блоками
    //   minDistHeart минимум тайлов до ближайшего сердца (необязательно)
    var STRUCTS = [
        { name: "ignotus-bio-turret",  cost: 40,  max: 1000, minDistSame: 6 },
        { name: "ignotus-bio-factory", cost: 120, max: 5,  minDistSame: 10, minDistHeart: 6 }
    ];

    // Блоки с этими именами накладывают охлаждение (имя с префиксом мода)
    var COLD_TURRETS = { "ignotus-kryo-turret": true };

    var TAG_GROW = "biomass-grow", TAG_BUILD = "biomass-build";

    var STRUCT_NAMES = {};
    for (var s = 0; s < STRUCTS.length; s++) STRUCT_NAMES[STRUCTS[s].name] = true;

    // ===== МНОЖЕСТВО ПОЗИЦИЙ =====
    // Добавление, удаление и проверка за O(1); list можно читать как массив.
    function makeSet() { return { list: [], at: {} }; }
    function setHas(s, pos) { return s.at[pos] !== undefined; }
    function setAdd(s, pos) {
        if (s.at[pos] !== undefined) return;
        s.at[pos] = s.list.length;
        s.list.push(pos);
    }
    function setDel(s, pos) {
        var i = s.at[pos];
        if (i === undefined) return;
        var last = s.list.pop();
        if (i < s.list.length) { s.list[i] = last; s.at[last] = i; }
        delete s.at[pos];
    }

    // ===== СОСТОЯНИЕ =====
    var B = { heart: null, embryo: null, cell: null, dead: null };
    var ready = false;
    var failed = 0;
    var tick = 0;
    var generation = 0;

    var growPts = 0, buildPts = 0;

    var all = makeSet();      // все клетки, сердца и зародыши
    var active = makeSet();   // активные клетки (край)
    var hearts = makeSet();   // большие сердца
    var embryos = makeSet();  // зародыши
    var feeders = makeSet();  // клетки у тепла (дают очки)
    var chilled = {};         // pos -> тик, до которого клетка охлаждена
    var structs = {};         // имя блока -> множество позиций
    var structBlocks = {};    // имя -> блок (кэш)
    var structWarned = {};
    var floorHeatX = [], floorHeatY = [];  // тепло пола (считается один раз)
    var heatField = [];       // расстояние до тепла для каждого тайла
    var heatSig = null;       // чтобы не пересчитывать поле без изменений
    var hasHeat = false;
    var mapW = 0, mapH = 0;
    var regenCursor = 0, regenAcc = 0;

    var HEAT_ATTR = null;
    var HEAT_BLOCK = null;

    var NX = [1, 0, -1, 0];
    var NY = [0, 1, 0, -1];

    // ===== УТИЛИТЫ =====
    function log(msg) { try { Log.info("[biomass] " + msg); } catch (e) {} }
    function err(msg) { try { Log.err("[biomass] " + msg); } catch (e) {} }

    function loadBlocks() {
        B.heart = Vars.content.block("ignotus-bio-heart");
        B.embryo = Vars.content.block("ignotus-bio-embryo");
        B.cell = Vars.content.block("ignotus-bio-cell");
        B.dead = Vars.content.block("ignotus-bio-dead");
        try { HEAT_ATTR = Packages.mindustry.world.meta.Attribute.heat; } catch (e) { HEAT_ATTR = null; }
        try { HEAT_BLOCK = Packages.mindustry.world.blocks.heat.HeatBlock; } catch (e2) { HEAT_BLOCK = null; }
        structBlocks = {};
        return B.heart != null && B.embryo != null && B.cell != null && B.dead != null;
    }

    function checkConfig() {
        var top = Math.max(CFG.embryoCost, CFG.heartCost, CFG.cellCost);
        for (var i = 0; i < STRUCTS.length; i++) top = Math.max(top, STRUCTS[i].cost);
        if (top > CFG.maxPoints) err("maxPoints (" + CFG.maxPoints + ") меньше самой дорогой цены (" + top + ")");
    }

    function kindOf(block) {
        if (block === B.cell) return "cell";
        if (block === B.dead) return "dead";
        if (block === B.heart) return "heart";
        if (block === B.embryo) return "embryo";
        return null;
    }

    function structSet(name) {
        if (!structs[name]) structs[name] = makeSet();
        return structs[name];
    }

    function register(b) {
        var pos = b.tile.pos();
        var kind = kindOf(b.block);
        if (kind == null) {
            // блок из списка построек?
            var nm = String(b.block.name);
            if (STRUCT_NAMES[nm]) setAdd(structSet(nm), pos);
            return;
        }
        setAdd(all, pos);
        if ((kind == "cell" || kind == "dead") && nearHeat(b.tile.x, b.tile.y)) setAdd(feeders, pos);
        if (kind == "cell") setAdd(active, pos);
        if (kind == "heart") setAdd(hearts, pos);
        if (kind == "embryo") setAdd(embryos, pos);
    }

    function forget(pos) {
        delete chilled[pos];
        setDel(all, pos);
        setDel(active, pos);
        setDel(hearts, pos);
        setDel(embryos, pos);
        setDel(feeders, pos);
    }

    function reset() {
        all = makeSet(); active = makeSet(); hearts = makeSet();
        embryos = makeSet(); feeders = makeSet();
        chilled = {}; structs = {};
        floorHeatX = []; floorHeatY = []; heatField = []; heatSig = null; hasHeat = false;
        regenCursor = 0; regenAcc = 0; tick = 0;
        growPts = CFG.startPoints; buildPts = CFG.startPoints;
    }

    // ===== СОХРАНЕНИЕ ОЧКОВ =====
    // rules.tags сохраняется вместе с картой, иначе загрузка обнуляет запасы.
    function loadPoints() {
        var g = Vars.state.rules.tags.get(TAG_GROW);
        var b = Vars.state.rules.tags.get(TAG_BUILD);
        if (g != null && !isNaN(Number(String(g)))) growPts = Number(String(g));
        if (b != null && !isNaN(Number(String(b)))) buildPts = Number(String(b));
    }

    function savePoints() {
        Vars.state.rules.tags.put(TAG_GROW, String(growPts));
        Vars.state.rules.tags.put(TAG_BUILD, String(buildPts));
    }

    // ===== ГЕОМЕТРИЯ =====
    function footLo(size) { return -Math.floor((size - 1) / 2); }
    function footHi(size) { return Math.floor(size / 2); }

    function canGrow(t) {
        if (t == null) return false;
        if (t.block() !== Blocks.air) return false;
        if (t.floor().isDeep()) return false;
        return true;
    }

    // Свободны ли тайлы области; свои клетки считаются свободными,
    // из зародышей — только тот, что стоит в selfPos
    function areaOk(cx, cy, size, team, selfPos) {
        var lo = footLo(size), hi = footHi(size);
        for (var dx = lo; dx <= hi; dx++) {
            for (var dy = lo; dy <= hi; dy++) {
                var t = Vars.world.tile(cx + dx, cy + dy);
                if (t == null) return false;
                if (t.floor().isDeep()) return false;
                if (t.block() === Blocks.air) continue;
                var b = t.build;
                if (b == null) return false; // статичная стена
                var k = kindOf(b.block);
                if (k == null || k == "heart" || b.team != team) return false;
                if (k == "embryo" && b.tile.pos() !== selfPos) return false;
            }
        }
        return true;
    }

    // Все тайлы области полностью свободны (для заводов и турелей)
    function footFree(ox, oy, size) {
        var lo = footLo(size), hi = footHi(size);
        for (var dx = lo; dx <= hi; dx++) {
            for (var dy = lo; dy <= hi; dy++) {
                if (!canGrow(Vars.world.tile(ox + dx, oy + dy))) return false;
            }
        }
        return true;
    }

    // Не залезает ли постройка на место будущего сердца
    function hitsReserved(ox, oy, size) {
        var lo = footLo(size), hi = footHi(size);
        var hLo = footLo(B.heart.size), hHi = footHi(B.heart.size);
        for (var i = 0; i < embryos.list.length; i++) {
            var t = Vars.world.tile(embryos.list[i]);
            if (t == null) continue;
            if (ox + hi >= t.x + hLo && ox + lo <= t.x + hHi &&
                oy + hi >= t.y + hLo && oy + lo <= t.y + hHi) return true;
        }
        return false;
    }

    function clearArea(cx, cy, size) {
        var lo = footLo(size), hi = footHi(size);
        for (var dx = lo; dx <= hi; dx++) {
            for (var dy = lo; dy <= hi; dy++) {
                var t = Vars.world.tile(cx + dx, cy + dy);
                if (t != null && t.block() !== Blocks.air) {
                    if (t.build != null) forget(t.build.tile.pos());
                    t.setNet(Blocks.air);
                }
            }
        }
    }

    // Свободные тайлы вокруг постройки (только по сторонам)
    function ringFree(b) {
        var s = b.block.size, lo = footLo(s), hi = footHi(s);
        var x0 = b.tile.x + lo - 1, x1 = b.tile.x + hi + 1;
        var y0 = b.tile.y + lo - 1, y1 = b.tile.y + hi + 1;
        var out = [], x, y, t;
        for (x = x0 + 1; x <= x1 - 1; x++) {
            t = Vars.world.tile(x, y0); if (canGrow(t)) out.push(t);
            t = Vars.world.tile(x, y1); if (canGrow(t)) out.push(t);
        }
        for (y = y0 + 1; y <= y1 - 1; y++) {
            t = Vars.world.tile(x0, y); if (canGrow(t)) out.push(t);
            t = Vars.world.tile(x1, y); if (canGrow(t)) out.push(t);
        }
        return out;
    }

    // Есть ли рядом постройка чужой команды
    function enemyNear(c) {
        for (var i = 0; i < 4; i++) {
            var n = Vars.world.tile(c.tile.x + NX[i], c.tile.y + NY[i]);
            if (n == null) continue;
            var nb = n.build;
            if (nb != null && nb.team !== c.team && kindOf(nb.block) == null) return true;
        }
        return false;
    }

    // Едкость: активная клетка разъедает чужие постройки рядом. true, если такие есть.
    function corrode(c) {
        var touched = false;
        for (var i = 0; i < 4; i++) {
            var n = Vars.world.tile(c.tile.x + NX[i], c.tile.y + NY[i]);
            if (n == null) continue;
            var nb = n.build;
            if (nb != null && nb.team !== c.team && kindOf(nb.block) == null) {
                nb.damage(CFG.corrodeDamage);
                touched = true;
            }
        }
        return touched;
    }

    // ===== ТЕПЛО =====
    function scanFloorHeat() {
        floorHeatX = []; floorHeatY = [];
        if (HEAT_ATTR == null) return;
        for (var x = 0; x < mapW; x++) {
            for (var y = 0; y < mapH; y++) {
                var t = Vars.world.tile(x, y);
                if (t == null) continue;
                var v = t.floor().attributes.get(HEAT_ATTR);
                if (v > 0.05) { floorHeatX.push(x); floorHeatY.push(y); }
            }
        }
    }

    function relax(i, j, cost) {
        if (heatField[j] + cost < heatField[i]) heatField[i] = heatField[j] + cost;
    }

    // Поле расстояний за два прохода по карте. Считается только когда
    // тепло изменилось, зато потом расстояние берётся мгновенно.
    function rebuildHeat(buildHeat) {
        var sig = buildHeat.join();
        if (sig === heatSig) return;
        heatSig = sig;

        var n = mapW * mapH, i, x, y, D = 1.414;
        heatField = new Array(n);
        for (i = 0; i < n; i++) heatField[i] = 9999;
        for (i = 0; i < floorHeatX.length; i++) heatField[floorHeatX[i] + floorHeatY[i] * mapW] = 0;
        for (i = 0; i < buildHeat.length; i += 2) heatField[buildHeat[i] + buildHeat[i + 1] * mapW] = 0;
        hasHeat = floorHeatX.length > 0 || buildHeat.length > 0;

        if (hasHeat) {
            for (y = 0; y < mapH; y++) {
                for (x = 0; x < mapW; x++) {
                    i = x + y * mapW;
                    if (x > 0) relax(i, i - 1, 1);
                    if (y > 0) {
                        relax(i, i - mapW, 1);
                        if (x > 0) relax(i, i - mapW - 1, D);
                        if (x < mapW - 1) relax(i, i - mapW + 1, D);
                    }
                }
            }
            for (y = mapH - 1; y >= 0; y--) {
                for (x = mapW - 1; x >= 0; x--) {
                    i = x + y * mapW;
                    if (x < mapW - 1) relax(i, i + 1, 1);
                    if (y < mapH - 1) {
                        relax(i, i + mapW, 1);
                        if (x > 0) relax(i, i + mapW - 1, D);
                        if (x < mapW - 1) relax(i, i + mapW + 1, D);
                    }
                }
            }
        }
        refreshFeeders();
    }

    // Расстояние (тайлы) до ближайшей точки тепла; 9999 если тепла нет
    function heatDist(x, y) {
        return hasHeat ? heatField[x + y * mapW] : 9999;
    }

    function nearHeat(x, y) {
        return heatDist(x, y) <= CFG.feedRadius;
    }

    // Тепло могло появиться или погаснуть: пересчитать, кто питается
    function refreshFeeders() {
        feeders = makeSet();
        for (var i = 0; i < all.list.length; i++) {
            var b = Vars.world.build(all.list[i]);
            if (b == null) continue;
            var k = kindOf(b.block);
            if ((k == "cell" || k == "dead") && nearHeat(b.tile.x, b.tile.y)) setAdd(feeders, all.list[i]);
        }
    }

    // ===== СКАНИРОВАНИЕ =====
    // Быстрый скан: только обновляемые постройки (Groups.build).
    function scan() {
        var buildHeat = [];
        Groups.build.each(function (b) {
            if (b == null || b.tile == null) return;
            if (kindOf(b.block) != null || STRUCT_NAMES[String(b.block.name)]) {
                register(b);
            } else if (HEAT_BLOCK != null) {
                try {
                    if (b instanceof HEAT_BLOCK && b.heat() > 0.1) {
                        buildHeat.push(b.tile.x, b.tile.y);
                    }
                } catch (e) { HEAT_BLOCK = null; }
            }
        });
        rebuildHeat(buildHeat);
        if (CFG.debug) {
            log("скан: очки рост " + Math.floor(growPts) + ", постройки " + Math.floor(buildPts) +
                ", питающихся клеток " + feeders.list.length + ", сердец " + hearts.list.length +
                ", построек массы " + all.list.length + ", активных " + active.list.length);
        }
    }

    // Полный обход тайлов: находит застывшие клетки и необновляемые постройки.
    function scanTiles() {
        for (var x = 0; x < mapW; x++) {
            for (var y = 0; y < mapH; y++) {
                var t = Vars.world.tile(x, y);
                if (t == null) continue;
                var b = t.build;
                if (b != null && b.tile === t) register(b);
            }
        }
    }

    // ===== ОЧКИ =====
    function incomeStep() {
        for (var i = feeders.list.length - 1; i >= 0; i--) {
            var b = Vars.world.build(feeders.list[i]);
            var kind = b == null ? null : kindOf(b.block);
            if (kind != "cell" && kind != "dead") setDel(feeders, feeders.list[i]);
        }
        var inc = CFG.baseIncome + feeders.list.length * CFG.heatIncome;
        growPts = Math.min(CFG.maxPoints, growPts + inc * (1 - CFG.buildShare));
        buildPts = Math.min(CFG.maxPoints, buildPts + inc * CFG.buildShare);
    }

    // ===== РОСТ =====
    // Ставит клетку. true, если получилось.
    function spawnCell(t, team) {
        t.setNet(B.cell, team, 0);
        if (t.build == null) return false;
        forget(t.pos()); // на этом месте могла остаться запись о погибшей клетке
        register(t.build);
        return true;
    }

    function convertToDead(b) {
        var t = b.tile, team = b.team, pos = t.pos();
        var frac = b.health / b.maxHealth;
        setDel(active, pos);
        t.setNet(B.dead, team, 0);
        if (t.build != null) t.build.health = t.build.maxHealth * frac;
    }

    // Выбор тайла (смещён к теплу) и постановка клетки. true, если поставили.
    function tryGrow(src, cand) {
        var pick = null, i;
        if (hasHeat && Math.random() < CFG.heatSeek) {
            var bestD = 99999;
            for (i = 0; i < cand.length; i++) {
                var d = heatDist(cand[i].x, cand[i].y) + Math.random() * 0.5;
                if (d < bestD) { bestD = d; pick = cand[i]; }
            }
        }
        if (pick == null) pick = cand[(Math.random() * cand.length) | 0];
        return spawnCell(pick, src.team);
    }

    // Живые источники роста; мёртвые записи заодно удаляются
    function collectSources(set, block, out) {
        for (var i = set.list.length - 1; i >= 0; i--) {
            var pos = set.list[i];
            var b = Vars.world.build(pos);
            if (b == null || b.block !== block) { forget(pos); continue; }
            out.push(b);
        }
    }

    function growStep() {
        var canPay = growPts >= CFG.cellCost && all.list.length < CFG.maxCells;
        if (!canPay && !CFG.corrodeWithoutPoints) return;

        var srcs = [], i;
        collectSources(hearts, B.heart, srcs);
        collectSources(embryos, B.embryo, srcs);
        if (srcs.length == 0) return; // без сердца рост стоит

        var budget = canPay ? Math.min(CFG.growPerStep, Math.floor(growPts / CFG.cellCost)) : 0;

        // 1) от источников (сердце, зародыш)
        if (budget > 0) {
            var src = srcs[(Math.random() * srcs.length) | 0];
            var cand = ringFree(src);
            if (cand.length > 0 && tryGrow(src, cand)) { growPts -= CFG.cellCost; budget--; }
        }

        // 2) от активных клеток: разъедание и застывание не зависят от очков
        var attempts = Math.min(CFG.growPerStep, active.list.length);
        for (i = 0; i < attempts && active.list.length > 0; i++) {
            if (budget <= 0 && !CFG.corrodeWithoutPoints) break;
            var pos = active.list[(Math.random() * active.list.length) | 0];
            var c = Vars.world.build(pos);
            if (c == null || c.block !== B.cell) { setDel(active, pos); continue; }
            var touched = corrode(c);
            var free = ringFree(c);
            if (free.length == 0) {
                // не застываем, пока клетка упирается в чужую постройку или не залечена
                if (!touched && c.health >= c.maxHealth - 1) convertToDead(c);
                continue;
            }
            if (budget > 0 && tryGrow(c, free)) { growPts -= CFG.cellCost; budget--; }
        }
    }

    // ===== СЕРДЦА И ЗАРОДЫШИ =====
    // true, если зародыш поставлен
    function trySpawnEmbryo(heart) {
        var team = heart.team;
        var best = null, bestD = 99999;
        for (var tries = 0; tries < 14; tries++) {
            var ang = Math.random() * Math.PI * 2;
            var dist = CFG.embryoMinDist + Math.random() * (CFG.embryoMaxDist - CFG.embryoMinDist);
            var x = Math.round(heart.tile.x + Math.cos(ang) * dist);
            var y = Math.round(heart.tile.y + Math.sin(ang) * dist);
            // место проверяется сразу под будущее сердце
            if (!areaOk(x, y, B.heart.size, team, -1)) continue;
            if (tooClose(embryos.list, x, y, B.heart.size + 1)) continue;
            var d = hasHeat ? heatDist(x, y) : Math.random() * 100;
            if (d < bestD) { bestD = d; best = Vars.world.tile(x, y); }
        }
        if (best == null) return false;
        clearArea(best.x, best.y, B.embryo.size);
        best.setNet(B.embryo, team, 0);
        if (best.build == null) return false;
        register(best.build);
        return true;
    }

    // true, если зародыш стал сердцем
    function matureEmbryo(pos) {
        var e = Vars.world.build(pos);
        if (e == null || e.block !== B.embryo) { forget(pos); return false; }
        var t = e.tile, team = e.team;
        if (!areaOk(t.x, t.y, B.heart.size, team, pos)) return false;
        clearArea(t.x, t.y, B.heart.size);
        t.setNet(B.heart, team, 0);
        if (t.build == null) return false;
        register(t.build);
        return true;
    }

    // ===== ПОСТРОЙКИ ЗА ОЧКИ =====
    function structBlock(def) {
        if (structBlocks[def.name] === undefined) {
            structBlocks[def.name] = Vars.content.block(def.name);
            if (structBlocks[def.name] == null && !structWarned[def.name]) {
                structWarned[def.name] = true;
                err("блок из STRUCTS не найден, пропускаю: " + def.name);
            }
        }
        return structBlocks[def.name];
    }

    function structCount(name) {
        var set = structSet(name);
        for (var i = set.list.length - 1; i >= 0; i--) {
            var b = Vars.world.build(set.list[i]);
            if (b == null || String(b.block.name) !== name) setDel(set, set.list[i]);
        }
        return set.list.length;
    }

    function tooClose(positions, x, y, minDist) {
        var min2 = minDist * minDist;
        for (var i = 0; i < positions.length; i++) {
            var t = Vars.world.tile(positions[i]);
            if (t == null) continue;
            var dx = t.x - x, dy = t.y - y;
            if (dx * dx + dy * dy < min2) return true;
        }
        return false;
    }

    // Ставит блок рядом со случайной активной клеткой. true, если поставили.
    function tryPlaceStruct(def, blk) {
        if (active.list.length == 0) return false;
        var size = blk.size, lo = footLo(size), hi = footHi(size);
        for (var tries = 0; tries < 10; tries++) {
            var c = Vars.world.build(active.list[(Math.random() * active.list.length) | 0]);
            if (c == null || c.block !== B.cell) continue;
            var d = (Math.random() * 4) | 0;
            var dx = NX[d], dy = NY[d];
            var ox = dx > 0 ? c.tile.x + 1 - lo : (dx < 0 ? c.tile.x - 1 - hi : c.tile.x);
            var oy = dy > 0 ? c.tile.y + 1 - lo : (dy < 0 ? c.tile.y - 1 - hi : c.tile.y);
            if (!footFree(ox, oy, size)) continue;
            if (hitsReserved(ox, oy, size)) continue;
            if (def.minDistSame && tooClose(structSet(def.name).list, ox, oy, def.minDistSame)) continue;
            if (def.minDistHeart && tooClose(hearts.list, ox, oy, def.minDistHeart)) continue;
            var t = Vars.world.tile(ox, oy);
            if (t == null) continue;
            t.setNet(blk, c.team, 0);
            if (t.build == null) continue;
            setAdd(structSet(def.name), t.pos());
            return true;
        }
        return false;
    }

    function spendStep() {
        if (hearts.list.length == 0 && embryos.list.length == 0) return; // без сердца ничего не строим
        var i;

        // 1) постройки по списку
        for (i = 0; i < STRUCTS.length; i++) {
            var def = STRUCTS[i];
            if (buildPts < def.cost) continue;
            var blk = structBlock(def);
            if (blk == null) continue;
            if (structCount(def.name) >= def.max) continue;
            if (tryPlaceStruct(def, blk)) buildPts -= def.cost;
        }

        // 2) зародыш -> сердце (первый, который доступен)
        if (buildPts >= CFG.heartCost) {
            var list = embryos.list.slice(); // список меняется во время обхода
            for (i = 0; i < list.length; i++) {
                if (matureEmbryo(list[i])) { buildPts -= CFG.heartCost; break; }
            }
        }

        // 3) новый зародыш
        if (buildPts >= CFG.embryoCost && hearts.list.length > 0 &&
            hearts.list.length + embryos.list.length < CFG.maxHearts) {
            var h = Vars.world.build(hearts.list[(Math.random() * hearts.list.length) | 0]);
            if (h != null && h.block === B.heart && trySpawnEmbryo(h)) buildPts -= CFG.embryoCost;
        }
    }

    // ===== РЕГЕНЕРАЦИЯ И ПРОБУЖДЕНИЕ =====
    function regenStep() {
        // дробный накопитель: ровно один обход за regenInterval тиков
        regenAcc += all.list.length / CFG.regenInterval;
        var per = Math.floor(regenAcc);
        regenAcc -= per;

        for (var i = 0; i < per && all.list.length > 0; i++) {
            if (regenCursor >= all.list.length) regenCursor = 0;
            var pos = all.list[regenCursor];
            var b = Vars.world.build(pos);
            if (b == null || kindOf(b.block) == null) {
                forget(pos); // на это место встаёт последний элемент, курсор не двигаем
                continue;
            }
            regenCursor++;

            // застывшая клетка просыпается: урон, свободное место рядом или чужая постройка
            if (b.block === B.dead) {
                var hurt = b.health < b.maxHealth - 1;
                if (hurt || (Math.random() < CFG.wakeChance && (ringFree(b).length > 0 || enemyNear(b)))) {
                    var frac = b.health / b.maxHealth, tt = b.tile, tm = b.team;
                    tt.setNet(B.cell, tm, 0);
                    if (tt.build != null) {
                        tt.build.health = tt.build.maxHealth * frac;
                        setAdd(active, pos);
                    }
                    continue;
                }
            }

            var ch = chilled[pos];
            if (ch !== undefined) {
                if (ch > tick) continue;
                delete chilled[pos];
            }
            if (b.health < b.maxHealth) b.heal(b.maxHealth * CFG.regenPercent);
        }
    }

    // ===== СОБЫТИЯ =====
    // Охлаждение. Если события нет в этой версии игры, скрипт всё равно работает.
    try {
        Events.on(EventType.BuildDamageEvent, function (e) {
            try {
                if (!ready || Vars.net.client()) return;
                var b = e.build;
                if (b == null || kindOf(b.block) == null) return;
                var src = e.source;
                if (src == null) return;
                var o = src.owner;
                if (o == null || o.block === undefined || !COLD_TURRETS[o.block.name]) return;
                chilled[b.tile.pos()] = tick + CFG.chillDuration;
                try { b.damagePierce(CFG.chillBonusDamage); } catch (e2) { b.damage(CFG.chillBonusDamage); }
            } catch (e3) { /* не ломаем игру из-за события */ }
        });
    } catch (e4) {
        err("BuildDamageEvent недоступен, охлаждение отключено: " + e4);
    }

    // Мгновенная регистрация сердец и зародышей, поставленных извне (редактор, консоль).
    try {
        Events.on(EventType.TileChangeEvent, function (e) {
            if (!ready || e.tile == null) return;
            var t = e.tile, b = t.build;
            if (b == null || b.tile !== t) return;
            var k = kindOf(b.block);
            if (k == "heart" || k == "embryo") register(b);
        });
    } catch (e5) {
        err("TileChangeEvent недоступен, сердца подхватываются сканом: " + e5);
    }

    // ===== ЗАПУСК =====
    Events.on(EventType.WorldLoadEvent, function () {
        ready = false;
        reset();
        failed = 0;
        var myGeneration = ++generation;
        Time.run(45, function () {
            if (myGeneration !== generation) return; // карту успели сменить
            try {
                if (!loadBlocks()) { err("блоки не найдены, проверь имена (ignotus-bio-*)"); return; }
                checkConfig();
                mapW = Vars.world.width();
                mapH = Vars.world.height();
                loadPoints();
                scanFloorHeat();
                rebuildHeat([]);   // тепло пола нужно до регистрации клеток
                scan();
                scanTiles();
                ready = true;
                log("запущено: сердец " + hearts.list.length + ", построек массы " + all.list.length +
                    ", тёплых тайлов пола " + floorHeatX.length);
            } catch (e) { err("старт: " + e); }
        });
    });

    Events.run(EventType.Trigger.update, function () {
        if (!ready) return;
        if (Vars.net.client()) return;
        if (!Vars.state.isGame() || Vars.state.isPaused()) return;
        tick++;
        try {
            if (tick % 60 == 0) { incomeStep(); spendStep(); savePoints(); }
            if (tick % CFG.growInterval == 0) growStep();
            regenStep();
            if (tick % CFG.scanInterval == 0) scan();
        } catch (e) {
            failed++;
            err("тик: " + e);
            if (failed >= 5) { ready = false; err("отключено после 5 ошибок"); }
        }
    });
})();
