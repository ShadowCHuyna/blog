/* Снегопад: лёгкий фоновый canvas.
   Часть эффекта «snow» — вырезается вместе с _includes/snow.html
   и assets/css/snow.css (см. комментарии там).

   Особенности:
   - не запускается, если пользователь просит уменьшенные анимации
     (prefers-reduced-motion) и следит за изменением этой настройки;
   - ставится на паузу, когда вкладка неактивна;
   - цвет снежинок зависит от темы (светлая/тёмная);
   - все параметры собраны в CONFIG ниже. */
(function () {
    'use strict';

    var canvas = document.getElementById('snow');
    if (!canvas) return; // защита: если canvas убрали, скрипт молча ничего не делает

    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    /* --- настройки (можно править под себя) --- */
    var CONFIG = {
        density: 34000,      // сколько пикселей площади «на одну снежинку»
        minFlakes: 16,       // минимум снежинок
        maxFlakes: 55,       // максимум снежинок
        minRadius: 0.7,      // радиус, px
        maxRadius: 2.6,
        minSpeed: 0.2,       // скорость падения, px за кадр
        maxSpeed: 0.9,
        darkColor: '255,255,255',  // белый снег на тёмной теме
        lightColor: '122,142,162', // приглушённый синий на светлой теме
        lightOpacity: 0.65          // множитель прозрачности на светлой теме
    };

    var DPR_CAP = 2; // не рендерим дальше 2x, чтобы не перегружать устройство
    var dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    var W = 0, H = 0;
    var flakes = [];
    var rafId = null;
    var paused = false;

    var mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');

    function isDark() {
        return document.documentElement.getAttribute('data-theme') === 'dark';
    }

    function rand(min, max) {
        return min + Math.random() * (max - min);
    }

    function makeFlake(spawnAnywhere) {
        var r = rand(CONFIG.minRadius, CONFIG.maxRadius);
        return {
            x: Math.random() * W,
            y: spawnAnywhere ? Math.random() * H : -r * 2 - Math.random() * 20,
            r: r,
            speed: rand(CONFIG.minSpeed, CONFIG.maxSpeed),
            phase: Math.random() * Math.PI * 2,
            phaseSpeed: rand(0.004, 0.014), // скорость покачивания
            sway: rand(0.2, 0.7),           // амплитуда покачивания
            drift: rand(-0.15, 0.15),       // лёгкий боковой снос
            alpha: rand(0.3, 0.7)
        };
    }

    function targetCount() {
        var n = Math.round((W * H) / CONFIG.density);
        return Math.max(CONFIG.minFlakes, Math.min(CONFIG.maxFlakes, n));
    }

    function resize() {
        W = window.innerWidth;
        H = window.innerHeight;
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
        canvas.style.width = W + 'px';
        canvas.style.height = H + 'px';
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // рисуем в CSS-пикселях

        var target = targetCount();
        while (flakes.length < target) flakes.push(makeFlake(true));
        if (flakes.length > target) flakes.length = target;
    }

    function draw() {
        ctx.clearRect(0, 0, W, H);

        var dark = isDark();
        var color = dark ? CONFIG.darkColor : CONFIG.lightColor;
        var opacityScale = dark ? 1 : CONFIG.lightOpacity;

        for (var i = 0; i < flakes.length; i++) {
            var f = flakes[i];

            f.y += f.speed;
            f.phase += f.phaseSpeed;
            f.x += f.drift + Math.sin(f.phase) * f.sway * 0.15;

            // за границей -> перенос: снизу наверх, по бокам заворачиваем
            if (f.y - f.r > H) {
                f.y = -f.r * 2;
                f.x = Math.random() * W;
            }
            if (f.x - f.r > W) f.x = -f.r;
            else if (f.x + f.r < 0) f.x = W + f.r;

            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(' + color + ',' + (f.alpha * opacityScale).toFixed(3) + ')';
            ctx.fill();
        }
    }

    function loop() {
        if (paused) return;
        draw();
        rafId = window.requestAnimationFrame(loop);
    }

    function start() {
        if (rafId !== null || paused) return;
        rafId = window.requestAnimationFrame(loop);
    }

    function stop() {
        paused = true;
        if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
        }
    }

    function clear() {
        ctx.clearRect(0, 0, W, H);
    }

    function init() {
        if (mqReduce.matches) {
            // пользователь просит минимум анимаций — снегопад не показываем
            stop();
            clear();
            return;
        }
        paused = false;
        resize();
        start();
    }

    /* --- события --- */

    var resizeTimer = null;
    window.addEventListener('resize', function () {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(resize, 150);
    });

    document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
            stop();
        } else if (!mqReduce.matches) {
            paused = false;
            start();
        }
    });

    // реакция на смену системной настройки анимаций
    if (mqReduce.addEventListener) {
        mqReduce.addEventListener('change', init);
    } else if (mqReduce.addListener) {
        mqReduce.addListener(init);
    }

    init();
})();