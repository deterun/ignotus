try { require("biomass"); } catch (e) { Log.err("[biomass] " + e); }


// ============================================================
//  ДИАЛОГОВАЯ СИСТЕМА ДЛЯ MINDUSTRY v8
//  Спрайты, масштабирование, функции, сменные портреты
//  + адаптация под мобильные устройства
// ============================================================


(function () {


    // === ПРЕФИКС МОДА ===
    // Спрайты мода лежат в атласе С ПРЕФИКСОМ внутреннего имени мода:
    // файл sprites/portrait-guard.png -> регион "ignotus-portrait-guard"
    // Должен совпадать с полем name в mod.hjson
    var MOD = "ignotus";


    function isMobile() {
        return Vars.mobile === true;
    }


    // === РАЗМЕРЫ ЭКРАНА В ЕДИНИЦАХ ИНТЕРФЕЙСА ===
    // Core.scene.getWidth() возвращает ПИКСЕЛИ, а size/width/height/pad
    // у ячеек таблиц сами умножаются на Scl.scl(). Поэтому экран нужно
    // сначала РАЗДЕЛИТЬ на Scl.scl(1), иначе масштаб применится дважды.
    // Поля (вырез экрана, отступ интерфейса) тоже вычитаются.
    function sceneW() {
        var s = Core.scene;
        return (s.getWidth() - (s.marginLeft || 0) - (s.marginRight || 0)) / Scl.scl(1);
    }


    function sceneH() {
        var s = Core.scene;
        return (s.getHeight() - (s.marginTop || 0) - (s.marginBottom || 0)) / Scl.scl(1);
    }


    // === НАСТРОЙКИ (доли экрана и единицы интерфейса) ===
    var SCALE = {
        dialogWidthRatio: 0.80,        // ширина диалога: 80% экрана на ПК
        dialogWidthRatioMobile: 0.92,  // и 92% на телефоне
        maxDialogWidth: 600,           // потолок ширины только на ПК
        textHeightRatio: 0.15,         // минимальная высота текста: 15% экрана
        minTextHeight: 70,
        maxTextHeight: 160,
        portraitRatio: 0.15,           // портрет: 15% меньшей стороны экрана
        minPortrait: 72,
        maxPortrait: 192,
        minTextWidth: 150
    };


    var BUTTONS = {
        width: 140,
        height: 44,
        choiceWidth: 160,
        choiceHeight: 40,
        minTouchHeight: 44             // минимум для пальца на телефоне
    };


    // === ПАУЗА ИГРЫ ВО ВРЕМЯ ДИАЛОГА ===
    // true = игра останавливается при открытии диалога.
    // В мультиплеере пауза невозможна - там просто не сработает.
    var AUTO_PAUSE = true;


    var COLORS = {
        text: Color.valueOf("e2e2e2"),
        name: Color.valueOf("e8c66a")
    };


    // === ДАННЫЕ ДИАЛОГА ===
    // {
    //   text: "текст реплики",
    //   portrait: "portrait-guard" (опционально, БЕЗ префикса мода),
    //   name: "Имя персонажа" (опционально),
    //   choices: [ { label: "текст", next: индекс, func: функция } ],
    //   end: true (последняя реплика в ветке),
    //   onShow: функция (при показе реплики),
    //   func: функция (после окончания печати)
    // }
    //
    // ИНДЕКСЫ РЕПЛИК:
    //   0-1  : старт
    //   2-3  : ветка "Кто ты?"
    //   4-6  : ветка "Что тут происходит?"
    //   7-9  : ветка ИИ, запускается только через DialogSystem.start(7)


    var dialogue = [
        // 0
        {
            text: "Привет! Я - страж этого блока.",
            portrait: "portrait-guard",
            name: "Страж",
            onShow: function () { print("[DIALOG] Начало диалога"); }
        },
        // 1
        {
            text: "Так что? С чего начнём?",
            portrait: "portrait-guard",
            name: "Страж",
            choices: [
                {
                    label: "Кто ты?",
                    next: 2,
                    func: function () { print("[DIALOG] Выбран вариант: Кто ты?"); }
                },
                {
                    label: "Что тут происходит?",
                    next: 4,
                    func: function () { print("[DIALOG] Выбран вариант: Что тут происходит?"); }
                },
                {
                    label: "Мне пора",
                    next: -1,
                    func: function () { print("[DIALOG] Диалог прерван"); }
                }
            ]
        },
        // 2
        {
            text: "Я страж. Сижу тут со времён... уже не помню.",
            portrait: "portrait-guard",
            name: "Страж"
        },
        // 3
        {
            text: "Впрочем, неважно. Держи совет: не доверяй блокам без текстур.",
            portrait: "portrait-guard",
            name: "Страж",
            end: true,
            func: function () { print("[DIALOG] Диалог завершён"); }
        },
        // 4
        {
            text: "Идёт война. За ресурсы, за территории, за выживание.",
            portrait: "portrait-mech",
            name: "Механизм"
        },
        // 5
        {
            text: "Я был создан для защиты этой местности.",
            portrait: "portrait-mech",
            name: "Механизм",
            func: function () {
                Call.sendChatMessage("[cyan]Механизм активирован");
            }
        },
        // 6
        {
            text: "Но теперь я просто диалоговый блок. Забавно, да?",
            portrait: "portrait-mech",
            name: "Механизм",
            end: true
        },
        // 7
        {
            text: "Обнаружен новый пользователь. Запуск протокола общения.",
            portrait: "portrait-ai",
            name: "ИИ Система"
        },
        // 8
        {
            text: "Вы можете настроить меня под свои нужды.",
            portrait: "portrait-ai",
            name: "ИИ Система",
            choices: [
                {
                    label: "Настроить",
                    next: 9,
                    func: function () {
                        if (typeof setupAI === "function") setupAI();
                    }
                },
                { label: "Позже", next: -1 }
            ]
        },
        // 9
        {
            text: "Настройки применены. Приятной работы, пользователь.",
            portrait: "portrait-ai",
            name: "ИИ Система",
            end: true,
            func: function () {
                if (typeof applyAISettings === "function") applyAISettings();
            }
        }
    ];


    // === СОСТОЯНИЕ ===
    var dialog = null;
    var textLabel = null;
    var nameLabel = null;
    var portraitImage = null;
    var choiceTable = null;
    var nextButton = null;
    var currentLine = 0;
    var shownChars = 0;
    var charTimer = 0;
    var isTyping = false;
    var currentPortrait = null;
    var portraitCache = {};          // id -> drawable
    var forcedPortrait = null;
    var realBlockName = null;
    var isDialogVisible = false;
    var pausedByUs = false;          // паузу поставили именно мы
    var lastScreenWidth = 0;
    var lastScreenHeight = 0;
    var textWidth = 0;               // считаются в buildDialog()
    var charsPerSecond = 30;


    // === МАСШТАБИРОВАНИЕ ===
    function clamp(v, min, max) {
        return v < min ? min : (v > max ? max : v);
    }


    function getUIScale() {
        return clamp(Math.min(sceneW(), sceneH()) / 720, 0.7, 1.3);
    }


    function getScaledWidth() {
        if (isMobile()) return Math.floor(sceneW() * SCALE.dialogWidthRatioMobile);
        return Math.floor(Math.min(sceneW() * SCALE.dialogWidthRatio, SCALE.maxDialogWidth));
    }


    function getScaledTextHeight() {
        return Math.floor(clamp(sceneH() * SCALE.textHeightRatio,
            SCALE.minTextHeight, SCALE.maxTextHeight));
    }


    function getPortraitSize() {
        return Math.floor(clamp(Math.min(sceneW(), sceneH()) * SCALE.portraitRatio,
            SCALE.minPortrait, SCALE.maxPortrait));
    }


    // Портрет НАД текстом - только на телефоне в вертикальной ориентации
    function isStackedLayout() {
        return isMobile() && sceneW() < sceneH();
    }


    // === ПАУЗА ИГРЫ ===
    // Снимаем только ту паузу, которую поставили сами.
    // В главном меню состояние игры не трогаем.
    function canPause() {
        return !Vars.net.active() && Vars.state.isGame();
    }


    function pauseGame() {
        if (!AUTO_PAUSE || pausedByUs) return;
        try {
            if (!canPause() || Vars.state.isPaused()) return;
            Vars.state.set(GameState.State.paused);
            pausedByUs = true;
        } catch (e) {
            print("[DIALOG] pauseGame failed: " + e);
        }
    }


    function resumeGame() {
        if (!pausedByUs) return;
        pausedByUs = false;
        try {
            if (canPause()) Vars.state.set(GameState.State.playing);
        } catch (e) {
            print("[DIALOG] resumeGame failed: " + e);
        }
    }


    // === ЗАГРУЗКА ПОРТРЕТА ===
    // Core.atlas.find() не возвращает null, поэтому проверяем через has()
    function loadPortrait(portraitId) {
        if (!portraitId) return null;
        if (portraitCache[portraitId]) return portraitCache[portraitId];


        var fullName = MOD + "-" + portraitId;
        if (!Core.atlas.has(fullName)) {
            print("[DIALOG] Portrait not found: " + fullName + ", trying default");
            fullName = MOD + "-dialog-portrait";
        }
        if (!Core.atlas.has(fullName)) {
            print("[DIALOG] Default portrait not found either");
            return null;
        }


        portraitCache[portraitId] = new TextureRegionDrawable(Core.atlas.find(fullName));
        return portraitCache[portraitId];
    }


    function setPortrait(portraitId) {
        var drawable = loadPortrait(portraitId);
        if (drawable === null || portraitImage === null) return;
        portraitImage.setDrawable(drawable);
        currentPortrait = portraitId;
    }


    function makeFrame() {
        var frameName = MOD + "-dialog-frame";
        if (Core.atlas.has(frameName)) {
            try {
                return new NinePatchDrawable(
                    new NinePatch(Core.atlas.find(frameName), 32, 32, 32, 32));
            } catch (e) {
                print("[DIALOG] NinePatch failed: " + e);
            }
        } else {
            print("[DIALOG] Frame not found: " + frameName + ", using Tex.pane");
        }
        return Tex.pane;
    }


    // === ПОСТРОЕНИЕ UI ===
    function buildDialog() {
        var self = new BaseDialog("");
        dialog = self;


        // На телефоне отдельная кнопка "Назад" дублирует "Пропустить"
        // и занимает дефицитную высоту - оставляем только системную "назад"
        if (isMobile()) {
            self.closeOnBack();
        } else {
            self.addCloseButton();
        }
        self.cont.center();


        var root = self.cont;
        root.defaults().pad(10);


        var stacked = isStackedLayout();
        var textHeight = getScaledTextHeight();
        var portraitSize = getPortraitSize();
        var uiScale = getUIScale();
        textWidth = Math.max(SCALE.minTextWidth,
            getScaledWidth() - 60 - (stacked ? 0 : portraitSize));


        var btnW = Math.floor(BUTTONS.width * uiScale);
        var btnH = Math.floor(BUTTONS.height * uiScale);
        if (isMobile()) {
            btnW = Math.max(btnW, 120);
            btnH = Math.max(btnH, BUTTONS.minTouchHeight);
        }


        root.table(makeFrame(), function (t) {
            t.defaults().pad(12);


            portraitImage = new Image();
            setPortrait(currentPortrait || "portrait-guard");


            if (stacked) {
                t.add(portraitImage).size(portraitSize, portraitSize).top().padBottom(8).row();
            } else {
                t.add(portraitImage).size(portraitSize, portraitSize).left().top().padRight(15);
            }


            t.table(Tex.pane, function (info) {
                info.defaults().left().padBottom(4);


                nameLabel = new Label("", new Label.LabelStyle(Fonts.def, COLORS.name));
                info.add(nameLabel).left().padBottom(8).row();


                textLabel = new Label("", new Label.LabelStyle(Fonts.def, COLORS.text));
                textLabel.setWrap(true);
                textLabel.setAlignment(Align.topLeft);
                // minHeight: длинный текст растягивает окно, а не наезжает на кнопки
                info.add(textLabel).width(textWidth).minHeight(textHeight).grow().left().top().row();


                choiceTable = new Table();
                info.add(choiceTable).growX().left();
            }).grow().left().padLeft(stacked ? 0 : 10);
        }).grow().row();


        root.table(Tex.pane, function (buttons) {
            buttons.button("Пропустить", function () { closeDialog(); })
                .size(btnW, btnH).expandX().center();


            nextButton = buttons.button("Далее", function () { advance(); })
                .size(btnW, btnH).get();
        }).growX().right().padTop(5);


        // Срабатывает при ЛЮБОМ способе закрытия
        self.hidden(function () {
            if (self !== dialog) return;   // старое окно при пересборке
            isDialogVisible = false;
            isTyping = false;
            resumeGame();
        });


        lastScreenWidth = Core.graphics.getWidth();
        lastScreenHeight = Core.graphics.getHeight();
    }


    function screenChanged() {
        return Core.graphics.getWidth() !== lastScreenWidth
            || Core.graphics.getHeight() !== lastScreenHeight;
    }


    // Пересборка открытого диалога (поворот телефона, изменение окна).
    // onShow и func повторно НЕ вызываются.
    function rebuildOpenDialog() {
        if (!isDialogVisible || dialog === null || !screenChanged()) return;


        var typed = shownChars;
        var wasTyping = isTyping;
        var old = dialog;


        dialog = null;
        old.hide(null);       // мгновенно, пауза сохраняется
        buildDialog();
        showLine(true);


        if (wasTyping) {
            shownChars = typed;
            textLabel.setText(dialogue[currentLine].text.substring(0, typed));
        } else {
            finishTyping(true);
        }
        dialog.show();
    }


    // === УПРАВЛЕНИЕ ДИАЛОГОМ ===
    function closeDialog() {
        isDialogVisible = false;
        isTyping = false;
        if (dialog !== null) dialog.hide();
        resumeGame();         // повторный вызов безопасен
    }


    function isValidIndex(i) {
        return typeof i === "number" && i >= 0 && i < dialogue.length && i % 1 === 0;
    }


    function goTo(index) {
        if (!isValidIndex(index)) {
            closeDialog();
            return;
        }
        currentLine = index;
        showLine();
    }


    function startDialogue(startIndex) {
        if (Vars.headless) return;   // на выделенном сервере нет интерфейса
        if (startIndex === undefined || startIndex === null) startIndex = 0;


        if (!isValidIndex(startIndex)) {
            print("[DIALOG] Bad start index: " + startIndex);
            return;
        }


        if (dialog !== null && screenChanged()) {
            var old = dialog;
            dialog = null;
            old.hide(null);
        }
        if (dialog === null) buildDialog();


        currentLine = startIndex;
        isDialogVisible = true;


        pauseGame();
        if (!dialog.isShown()) dialog.show();
        showLine();


        print("[DIALOG] Открыт диалог, стартовая реплика: " + startIndex);
    }


    // silent = true: только перерисовать, без колбэков
    function showLine(silent) {
        if (!isValidIndex(currentLine)) {
            closeDialog();
            return;
        }


        var line = dialogue[currentLine];
        shownChars = 0;
        charTimer = 0;
        isTyping = true;


        setPortrait(forcedPortrait !== null ? forcedPortrait : line.portrait);


        // Цвет имени задаётся стилем (COLORS.name), тег [accent] не нужен
        nameLabel.setText(line.name ? line.name : "");
        textLabel.setText("");
        choiceTable.clear();


        nextButton.setDisabled(hasChoices(line));
        nextButton.setText(line.end && !hasChoices(line) ? "Закрыть" : "Далее");


        if (!silent && typeof line.onShow === "function") {
            try {
                line.onShow();
            } catch (e) {
                print("[DIALOG] onShow error: " + e);
            }
        }
    }


    // Пустой массив choices не должен блокировать диалог
    function hasChoices(line) {
        return !!(line.choices && line.choices.length > 0);
    }


    // === ПЕЧАТНАЯ МАШИНКА ===
    // Цветовые теги вида [red] добавляются целиком, чтобы не мелькали на экране
    function nextCharIndex(text, i) {
        if (text.charAt(i) === "[") {
            if (text.charAt(i + 1) === "[") return i + 2;
            var close = text.indexOf("]", i + 1);
            if (close !== -1) return close + 1;
        }
        return i + 1;
    }


    function updateTyping() {
        if (dialog === null || !isDialogVisible) return;


        // Поддержание паузы, если что-то её сняло
        if (pausedByUs && canPause() && !Vars.state.isPaused()) {
            Vars.state.set(GameState.State.paused);
        }


        if (!isTyping || !isValidIndex(currentLine)) return;


        var line = dialogue[currentLine];


        // Время кадра напрямую: на паузе Time.delta может быть нулевым
        charTimer += Math.min(Core.graphics.getDeltaTime() * 60, 6);


        var need = 60 / charsPerSecond;
        var before = shownChars;
        while (charTimer >= need && shownChars < line.text.length) {
            charTimer -= need;
            shownChars = nextCharIndex(line.text, shownChars);
        }


        if (shownChars >= line.text.length) {
            finishTyping();
        } else if (shownChars !== before) {
            textLabel.setText(line.text.substring(0, shownChars));
        }
    }


    function finishTyping(silent) {
        isTyping = false;


        if (!isValidIndex(currentLine)) {
            closeDialog();
            return;
        }


        var line = dialogue[currentLine];
        shownChars = line.text.length;
        textLabel.setText(line.text);


        if (!silent && typeof line.func === "function") {
            try {
                line.func();
            } catch (e) {
                print("[DIALOG] func error: " + e);
            }
            // func могла закрыть диалог или перейти на другую реплику
            if (!isDialogVisible || dialogue[currentLine] !== line) return;
        }


        if (hasChoices(line)) addChoices(line);
        nextButton.setDisabled(hasChoices(line));
    }


    function addChoices(line) {
        var count = line.choices.length;
        var cs = getUIScale();
        var chW = Math.floor(BUTTONS.choiceWidth * cs);
        var chH = Math.floor(BUTTONS.choiceHeight * cs);
        var vertical = count > 2;


        if (isMobile()) {
            chW = Math.max(chW, BUTTONS.choiceWidth);
            chH = Math.max(chH, BUTTONS.minTouchHeight);
            // В ряд, если помещаются: в альбомной ориентации мало высоты
            vertical = isStackedLayout() || count * (chW + 8) > textWidth;
        }


        choiceTable.clear();
        for (var i = 0; i < count; i++) {
            (function (choice) {
                var cell = choiceTable.button(choice.label, function () {
                    choose(line, choice);
                }).size(chW, chH);


                if (vertical) {
                    cell.padBottom(6).left().row();
                } else {
                    cell.padRight(8).left();
                }
            })(line.choices[i]);
        }
    }


    function choose(line, choice) {
        // защита от повторного нажатия и устаревших кнопок
        if (!isDialogVisible || dialogue[currentLine] !== line) return;


        if (typeof choice.func === "function") {
            try {
                choice.func();
            } catch (e) {
                print("[DIALOG] choice func error: " + e);
            }
            // func сама переключила реплику - не перебиваем её
            if (!isDialogVisible || dialogue[currentLine] !== line) return;
        }


        if (choice.next === -1) {
            closeDialog();
        } else if (choice.next === undefined || choice.next === null) {
            goTo(currentLine + 1);
        } else {
            goTo(choice.next);
        }
    }


    // === КНОПКА "ДАЛЕЕ" ===
    function advance() {
        if (!isDialogVisible || !isValidIndex(currentLine)) return;


        var line = dialogue[currentLine];


        if (isTyping) {
            finishTyping();
        } else if (hasChoices(line)) {
            return;
        } else if (line.end) {
            closeDialog();
        } else {
            goTo(currentLine + 1);
        }
    }


    // === ПОИСК БЛОКА ===
    // Сначала точное имя своего мода, затем запасной поиск по части имени
    function findDialogBlock() {
        var exact = MOD + "-dialog-block";
        var blocks = Vars.content.blocks();
        var fallback = null;
        for (var i = 0; i < blocks.size; i++) {
            var name = String(blocks.get(i).name);
            if (name === exact) {
                fallback = name;
                break;
            }
            if (fallback === null && name.indexOf("dialog-block") !== -1) fallback = name;
        }
        realBlockName = fallback;
    }


    findDialogBlock();


    // === СОБЫТИЯ ===
    Events.on(EventType.WorldLoadEvent, function (e) {
        findDialogBlock();
        if (isDialogVisible) {
            pausedByUs = false;   // это уже другой мир
            closeDialog();
        }
    });


    Events.on(EventType.TapEvent, function (e) {
        if (Vars.headless || realBlockName === null) return;
        // В мультиплеере событие приходит и от тапов ДРУГИХ игроков
        if (e.player != Vars.player) return;
        if (e.tile == null || e.tile.block() == null) return;
        if (String(e.tile.block().name) === realBlockName && !isDialogVisible) {
            startDialogue(0);
        }
    });


    Events.on(EventType.ResizeEvent, function (e) {
        // post: дожидаемся, пока интерфейс применит новые размеры
        Core.app.post(run(rebuildOpenDialog));
    });


    Events.run(Trigger.update, function () {
        updateTyping();
    });


    // === ПУБЛИЧНЫЙ API ===
    var api = {
        start: function (index) {
            startDialogue(index);
        },
        startWithPortrait: function (portraitId, index) {
            forcedPortrait = portraitId;
            startDialogue(index);
        },
        clearForcedPortrait: function () {
            forcedPortrait = null;
        },
        setSpeed: function (charsPerSec) {
            if (typeof charsPerSec === "number" && charsPerSec > 0) {
                charsPerSecond = charsPerSec;
            }
        },
        setAutoPause: function (enabled) {
            AUTO_PAUSE = !!enabled;
            if (!AUTO_PAUSE) resumeGame();
            else if (isDialogVisible) pauseGame();
        },
        addLine: function (lineData) {
            if (!lineData || typeof lineData.text !== "string") {
                print("[DIALOG] addLine: нужно строковое поле text");
                return -1;
            }
            dialogue.push(lineData);
            return dialogue.length - 1;
        },
        clear: function () {
            if (isDialogVisible) closeDialog();
            dialogue = [];
            currentLine = 0;
        },
        getState: function () {
            return {
                currentLine: currentLine,
                isTyping: isTyping,
                isVisible: isDialogVisible
            };
        }
    };


    // === ЭКСПОРТ В ГЛОБАЛЬНУЮ ОБЛАСТЬ ===
    // Объекта "global" в Mindustry НЕТ. Пишем прямо в общий scope скриптов:
    // так имена видны из консоли и из других скриптов.
    var root = Vars.mods.scripts.scope;
    root.DialogSystem = api;
    root.__dialog = function (startIndex) {
        startDialogue(startIndex);
    };


})();


// ============================================================
//  DialogSystem.start(0);           // Обычный запуск
//  DialogSystem.start(7);           // Ветка ИИ
//  DialogSystem.setSpeed(50);       // Быстрая печать
//  DialogSystem.setAutoPause(true); // Пауза игры в диалоге
//  DialogSystem.addLine({ text: "Реплика", portrait: "portrait-ai", name: "ИИ" });
// ============================================================











































