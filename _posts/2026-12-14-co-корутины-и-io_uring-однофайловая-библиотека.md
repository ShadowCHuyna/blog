---
title: корутины в C
date: 2026-12-14T21:00:00.000+10:00
last_modified_at: 2026-12-14T21:00:00.000+10:00
author: Sch
authors: ["Sch"]
description: co - stb-style библиотека на C корутины на ucontext и асинхронный I/O через io_uring.
layout: article
tags: [c, coroutines, io_uring, linux, programming]
---

Корутины на ucontext и асинхронный I/O через io_uring. Один .h файл. OwO

[github](https://github.com/ShadowCHuyna/co)

---

### Оглавление

- [Зачем](#зачем)
- [Использование](#использование)
  - [Корутина-генератор](#корутина-генератор)
  - [Планировщик](#планировщик)
  - [Асинхронный I/O](#асинхронный-ио)
  - [Join и мьютексы](#join-и-мьютексы)
- [Как устроено внутри](#как-устроено-внутри)
- [Подключение](#подключение)

---

### Зачем

Нужен был async в C. Потоки - это память на каждый и переключения контекстов, а libuv - это callback hell. Хотелось что-то попроще.

co решает это одним `.h` файлом:

- **Корутины** - `co_init` / `co_resume` / `co_yield`, ручное управление с передачей значения в обе стороны (`co_resume_v` / `co_yield_v`)
- **Планировщик** - много корутин, один поток: `co_sched_spawn` / `co_sched_run`
- **Асинхронный I/O, который выглядит блокирующим** - `co_read`, `co_write`, `co_send`, `co_recv`, `co_accept`...
- **Join** - `co_join`, `co_join_all`, `co_join_any`: ждать одну / все / любую
- **Мьютексы** между корутинами одного планировщика
- **Отмена и таймауты** - `co_cancel`, `co_poll` с таймаутом, `co_sleep_ms`
- **Настройка** - размер стека корутины и guard-страница, глубина очереди io_uring
- **stb-style**: один `.h`, никаких зависимостей

Сразу об ограничениях: только Linux, ядро с io_uring (5.19+), планировщик однопоточный.

---

### Использование

#### Корутина-генератор

Самый простой случай - корутина без планировщика, ручное resume/yield:

```c
#define CO_IMPLEMENTATION
#include "co.h"
#include <stdio.h>

void generator(int count) {
    for (int i = 0; i < count; i++)
        co_yield_v((void*)i);
}

int main() {
    co_t coro;
    co_init(&coro, (co_fn)generator, (void*)5);

    while (co_resume(&coro) == CORO_YIELDED)
        printf("generated out: %d\n", (int)co_yielded_value(&coro));

    return 0;
}
```

`co_yield_v` отдаёт значение наружу, `co_resume_v` передаёт значение внутрь - значение ходит в обе стороны.

#### Планировщик

Если корутин больше одной, есть планировщик. Две корутины честно уступают друг другу:

```c
void co_1(void) {
    for (int i = 0; i < 5; i++) {
        printf("coro 1: %d\n", i);
        co_yield();
    }
}

void co_2(void) {
    for (int i = 0; i < 5; i++) {
        printf("coro 2: %d\n", i);
        co_yield();
    }
}

int main(void) {
    co_sched_t sched;
    co_sched_init(&sched);

    co_sched_spawn(&sched, (co_fn)co_1, NULL);
    co_sched_spawn(&sched, (co_fn)co_2, NULL);

    co_sched_run(&sched);

    co_sched_free(&sched);
    return 0;
}
```

Корутина останавливается на `co_yield()`, возвращается в очередь - планировщик запускает следующую. Всё в одном потоке, никаких pthreads.

#### Асинхронный I/O

Главный трюк: `co_read` выглядит как обычный блокирующий `read`, но поток он не блокирует:

```c
void reader(char *path) {
    int fd = open(path, O_RDONLY);
    if (fd < 0) { perror("open"); return; }

    char buf[1024];
    int r = co_read(fd, buf, sizeof(buf) - 1); // корутина спит здесь
    if (r < 0) { perror("co_read"); co_close(fd); return; }
    buf[r] = 0;

    printf("%s\n", buf);
    co_close(fd);
}

int main(void) {
    co_sched_t sched;
    co_sched_init(&sched);

    co_sched_spawn(&sched, (co_fn)reader, "file1.txt");
    co_sched_spawn(&sched, (co_fn)reader, "file2.txt");

    co_sched_run(&sched);
    co_sched_free(&sched);
    return 0;
}
```

Обе корутины выполняются "параллельно": первая вызвала `co_read` и уснула, планировщик сразу запустил вторую. Когда ядро завершит чтение - первая проснётся. Без callback'ов и без epoll.

Что есть:

- **файлы**: `co_read`, `co_write`, `co_pread`, `co_pwrite`, `co_readv`, `co_writev`, `co_close`, `co_fsync`
- **сеть**: `co_socket`, `co_accept`, `co_connect`, `co_send`, `co_recv`, `co_sendmsg`, `co_recvmsg`, `co_shutdown`
- **ожидание**: `co_poll` (с таймаутом), `co_sleep_ms`
- **отмена**: `co_cancel` - отменить незавершённые I/O корутины

Важно: асинхронный I/O работает только внутри корутин, запущенных через `co_sched_spawn` - им нужен планировщик

#### Join и мьютексы

`co_join_all` ждёт всех, `co_join_any` - первого завершившегося, `co_join` - одну конкретную:

```c
co_t *r = co_sched_spawn(sched, reader, path);
co_t *s = co_sched_spawn(sched, sender, path);
co_t *all[2] = { r, s };

co_join_all(all, 2);
```

А если нужно - обычный мьютекс между корутинами одного планировщика: `co_mutex_lock` / `co_mutex_unlock` / `co_mutex_try_lock`. Повторный захват своего же мьютекса вернёт `-EDEADLK`.

---

### Как устроено внутри

**Корутины** - классический `ucontext`: `getcontext` / `makecontext` / `swapcontext`. У каждой корутины свой стек: анонимный `mmap`, снизу `PROT_NONE` guard-страница, чтобы переполнение стека не задело чужую память. Текущая корутина лежит в переменной `co_current` - поэтому `co_yield()` и `co_read()` всегда знают, кто их вызвал.

**Планировщик** - две очереди на связных списках: корутины, готовые к выполнению, и спящие. `co_sched_run()` достаёт корутину из первой очереди и исполняет её, пока та не сделает `co_yield()` (вернулась в очередь) или не ушла в I/O (уснула).

**io_uring** - голые syscall'ы `io_uring_setup` / `io_uring_enter`, без liburing. Каждый I/O-вызов устроен одинаково:

Кольцо обслуживает внутренняя корутина `io_loop`: она вычитывает завершения из completion ring и по `user_data` будит соответствующие корутины. Когда исполнять нечего, но есть незавершённые запросы - она блокируется в `io_uring_enter(GETEVENTS)` и ждёт от ядра.

---

### Подключение

Скачать `co.h` из корня репозитория и положить рядом с проектом.

В **одном** `.c` файле:

```c
#define CO_IMPLEMENTATION
#include "co.h"
```

Во всех остальных:

```c
#include "co.h"
```

Собрать:

```sh
gcc -std=c11 -o app app.c
```

liburing не нужен - только ядро Linux с io_uring. Примеры из `examples/` запускаются так: `make example E=<name>`, тесты - `make test`.

В `examples/` также есть echo-сервер и клиент (`echo_server` / `echo_client`): по корутине на соединение, как в нормальных async-серверах, только кода в разы меньше.