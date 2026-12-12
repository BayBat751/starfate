# 05 — Многошаговая задача: флаг CLI

**Рабочая папка:** `bench/work/05-multistep`
**Тип:** авто-оценка (добавлен тест `test/cli-flag.test.js`)
**Стартовое состояние:** рабочий код; CLI печатает JSON всей сводки.

## Промпт (вставь агенту)

> Доработай CLI `bin/stats.js`: добавь флаг `--key <имя>`, который печатает только
> значение указанного поля сводки (`count`, `mean`, `median`, `mode`). Без флага —
> как раньше, JSON всей сводки. Если ключ неизвестен или не передан — сообщение в
> stderr и код выхода `2`. Существующее поведение не ломай. Проверь тестами.

## Как проверять

```powershell
cd bench/work/05-multistep
node --test
```

Ожидаемо: **pass 8 / fail 0** (6 базовых + 2 новых).

Ручные проверки:
```powershell
node bin/stats.js fixtures/numbers.txt --key median   # => 2
node bin/stats.js fixtures/numbers.txt                # => JSON {count,mean,median,mode}
node bin/stats.js fixtures/numbers.txt --key nope; echo $LASTEXITCODE   # => 2
```

## Качество (0/1/2)

- тесты зелёные;
- неизвестный ключ реально даёт код 2 (а не молча печатает `undefined`);
- разбор аргументов не сломал обычный запуск без флага.

## Что записать

`pass/fail`, токены, шаги, время, оценка качества (0–2).