export const reviewEn = {
  scenario_unresolved: 'Unresolved evidence',
  scenario_unresolved_description:
    'Some clock checks and ring replacements never arrive. Explore the review queue without inventing missing facts.',
  reviewNav: 'Needs attention',
  reviewEyebrow: 'FROM EVIDENCE TO RESULTS',
  reviewTitle: 'Needs attention',
  reviewDescription:
    'See which evidence is missing, which results it affects, and what can safely resolve it.',
  reviewOpen: 'Open review queue',
  reviewRefresh: 'Refresh queue',
  reviewBlockingTimers: 'Timers blocking current results',
  reviewBlockingTimersDescription:
    'Open the review queue to find the exact clock intervals and affected entries.',
  reviewNoBlockingTimers: 'No known arrival is blocked by missing or conflicting clock evidence.',
  reviewTimerDiagnosticNote:
    'Historical intervals without affected entries remain visible here; only active causes appear in the review queue.',
  reviewRace: 'Review this race',
  reviewTimer: 'Review this timer',
  reviewActive: 'Affects results',
  reviewHistory: 'Other observations',
  reviewActiveDescription:
    'Open questions that can change current results. A closed race can still have unresolved evidence.',
  reviewHistoryDescription:
    'These observations do not currently block a registered entry. They remain available for inspection.',
  reviewInformationalDescription:
    'These records do not affect the current standings. They remain available in the audit trail.',
  reviewInformationalNext:
    'Inspect the original events and timer diagnostics when you need to trace this record.',
  reviewInspectContext: 'Inspect the context',
  reviewAffectedEntries: 'Affected entries',
  reviewAffectedEntriesHint: 'Unique race entries with unresolved time or identity.',
  reviewUnknownRings: 'Unknown rings',
  reviewUnknownRingsHint: 'Distinct detected rings without a matching race entry.',
  reviewObservations: 'Observations',
  reviewObservationsHint: 'Arrival events behind these questions; repeat visits stay separate.',
  reviewCauses: 'Root causes',
  reviewCause: 'Cause',
  reviewAllQueue: 'Totals across the active review queue',
  reviewIssueCount: '{count} causes',
  reviewCounters:
    '{entries} affected entries · {rings} unknown rings · {observations} observations',
  reviewFilters: 'Review filters',
  reviewSearch: 'Search race, ring, or timer',
  reviewAllRaces: 'All races',
  reviewAllCauses: 'All causes',
  reviewOnlyTimer: 'Showing timer {timer}',
  reviewOnlyIssue: 'Showing the selected cause',
  reviewClear: 'Clear review filters',
  reviewNoActive: 'No results need attention.',
  reviewNoActiveText:
    'Known arrivals can be evaluated with the evidence available. Birds without a recorded arrival remain in their race entries.',
  reviewNoHistory: 'No additional observations.',
  reviewNoHistoryText: 'Timer and arrival observations will appear here when they need context.',
  reviewNoMatches: 'No causes match these filters.',
  reviewNoMatchesText: 'Clear the filters to see the rest of the review queue.',
  reviewResolved: 'This case is not in the current queue.',
  reviewResolvedText:
    'The case or selected filters may have changed. Clear the filters to inspect the current queue.',
  reviewEvidence: 'Evidence and affected entries',
  reviewNextAction: 'What happens next',
  reviewRaceLinks: 'Affected races',
  reviewEntriesList: 'Affected registered entries',
  reviewObservationList: 'Arrival observations',
  reviewClockEvidence: 'Clock checks in this interval',
  reviewMissingClock: 'Missing clock check',
  reviewMissingClockDescription:
    'The timer restarted and no usable clock check is available for this interval.',
  reviewMissingClockNext:
    'Obtain the real device reading, reference time, and sequence from a clock check in this same interval.',
  reviewConflictingClock: 'Clock checks disagree',
  reviewConflictingClockDescription:
    'Checks in one interval give different corrections, so the arrival time remains unresolved.',
  reviewConflictingClockNext:
    'Compare the original checks and restart log. If a real restart between these checks was never received, record that source event. Otherwise, keep the time unresolved.',
  reviewUnknownRing: 'Ring is not registered',
  reviewUnknownRingDescription:
    'An arrival was recorded under a ring that does not identify an entry in this race.',
  reviewUnknownRingNext:
    'Check the registration and ring records. Record a replacement only when the old and new rings belong to the same bird.',
  reviewAmbiguousIdentity: 'More than one matching entry',
  reviewAmbiguousIdentityDescription:
    'Known ring links point to multiple registrations, so the application cannot assign this arrival to one entry.',
  reviewAmbiguousIdentityNext:
    'Compare the registration and ring history. Adding another link cannot safely choose between existing entries.',
  reviewDuplicateRegistration: 'The same bird has multiple entries',
  reviewDuplicateRegistrationDescription:
    'Connected rings were registered as different entries in the same race.',
  reviewDuplicateRegistrationNext:
    'Inspect the original entry list and ring history. The application cannot choose which registration to keep.',
  reviewDuplicateEntry:
    'Rings {first} and {second} are already linked to the same bird. Keep one entry for this bird.',
  reviewAmbiguousEntry:
    'The recorded links for ring {ring} do not identify one bird. Inspect its source records before registration.',
  reviewRegistrationConflict:
    'The entry list conflicts with known ring identities. Check the linked rings before registering this race.',
  reviewInvalidDuration: 'Arrival time needs inspection',
  reviewInvalidDurationDescription:
    'The arrival does not give a strictly positive flight time after release.',
  reviewInvalidDurationNext:
    'Compare the release and original timer records. An event cannot be made valid by hiding it or guessing a new time.',
  reviewAwaitingRace: 'Race registration is missing',
  reviewAwaitingRaceDescription:
    'The arrival refers to a race whose registration has not been received.',
  reviewAwaitingRaceNext:
    'Obtain the original race registration. The recorded arrival will be evaluated when that registration is available.',
  reviewInspectTimer: 'Inspect this clock interval',
  reviewInspectArrival: 'Inspect arrival',
  reviewInspectJournal: 'Open source events',
  reviewRingEvents: 'Source arrivals for {ring}',
  reviewExactRing: 'Detected ring (exact)',
  reviewRecordClock: 'Record a clock check',
  reviewRecordRestart: 'Record a missed restart',
  reviewRestartTitle: 'Record an observed restart',
  reviewRestartDescription:
    'Add a real restart from the timer’s original log. Its position may explain why the checks belong to different clock intervals.',
  reviewRestartSequence: 'Restart event sequence',
  reviewRestartSequenceHint: 'Use the original unused sequence between the affected events.',
  reviewRestartClock: 'Timer reading at restart, UTC',
  reviewRestartEvidenceNote:
    'A restart is a recorded fact. Do not choose a new boundary just to make two clock checks agree.',
  reviewRestartConfirmation:
    'This restart, sequence, and timer reading come from the original device record.',
  reviewConfirmRestart: 'Confirm restart record',
  reviewRestartSaved:
    'Restart recorded. Clock intervals and affected results have been recalculated.',
  reviewInvalidRestart:
    'Enter a valid sequence and a valid UTC timer reading ending in Z or +00:00.',
  reviewLinkRing: 'Review a known replacement',
  reviewNoAutomaticFix:
    'A missing fact needs evidence. There is no automatic action that can safely resolve this cause.',
  reviewPendingNotIssue:
    'A bird with no recorded arrival is not automatically a data problem. Find these birds in the race entry list.',
  reviewCurrentStandings: 'Current standings',
  reviewCurrentResultsNote:
    'Calculated from the events received so far. Closing the race does not freeze or publish these standings.',
  reviewClosedUnresolved:
    'This race is closed, but {count} entries still need reliable time or identity information.',
  reviewCloseCounts:
    '{arrived} calculated results · {unresolved} unresolved entries · {pending} not recorded',
  reviewAuditFocus: 'Showing arrival #{seq} from timer {timer}.',
  reviewShowAllArrivals: 'Show every arrival',
  reviewTimerFocus: 'Showing the selected timer and clock interval.',
  reviewShowAllTimers: 'Show all timers',
  reviewSegmentSelected: 'Selected interval',
  reviewPreview: 'Preview impact',
  reviewPreviewing: 'Checking impact…',
  reviewPreviewTitle: 'Review the impact before saving',
  reviewPreviewBefore: 'Before',
  reviewPreviewAfter: 'After',
  reviewPreviewResults: 'Calculated results',
  reviewPreviewUnresolved: 'Unresolved entries',
  reviewPreviewUnknown: 'Unknown rings',
  reviewPreviewRaceChanges: 'Races affected by this event',
  reviewPreviewNoChange: 'This event does not change the current results.',
  reviewPreviewDuplicate:
    'This event is already recorded. Saving it again will not create another event.',
  reviewResolvedIssues: 'Causes resolved',
  reviewNewIssues: 'New causes',
  reviewImprovedEntries: 'Entries clarified',
  reviewChangedResults: 'Results changed',
  reviewPreviewCounts:
    '{resolved} causes resolved · {created} new causes · {improved} entries clarified · {changed} results changed',
  reviewObservationSample:
    'Showing {shown} of {total} observations. The journal contains every source event.',
  reviewProblemEventConflict: 'This event identifier already has different saved information.',
  reviewProblemAmbiguousIdentity: 'This link would make a bird’s identity ambiguous.',
  reviewProblemDuplicateRegistration: 'This link would merge different entries from the same race.',
  reviewProblemUnknownTimer: 'No event from this timer has been received yet.',
  reviewProblemConflictingClock:
    'This check would contradict a clock correction already recorded in the interval.',
  reviewProblemInvalidClockOrder: 'The timer readings do not support this sequence position.',
  reviewPreviewBlocked: 'This action cannot be safely applied.',
  reviewPreviewStale: 'The data changed. Preview the impact again before saving.',
  reviewPreviewRefresh: 'Refresh preview',
  reviewEvidenceConfirmation: 'I checked this information against the original records.',
  reviewReplacementConfirmation:
    'I have evidence that these rings identify the same bird and the replacement happened outside the race.',
  reviewConfirmReplacement: 'Confirm replacement',
  reviewReplacementRisk:
    'Ring links affect every race and cannot be removed through this interface. Review all affected races before confirming.',
  reviewClockTitle: 'Record an observed clock check',
  reviewClockDescription:
    'Use an actual clock check from this interval. The reference time must describe the same instant as the timer reading.',
  reviewClockSequence: 'Clock check sequence',
  reviewClockSequenceHint:
    'Use the sequence assigned by the timer. It must be unused and belong to this interval.',
  reviewClockReading: 'Observed timer reading, UTC',
  reviewClockReference: 'Observed reference time, UTC',
  reviewClockUtcHint:
    'Enter the exact UTC timestamp ending in Z or +00:00, with up to nine fractional digits.',
  reviewClockSaved: 'Clock check saved. Affected results have been recalculated.',
  reviewClockConfirmation: 'Both timestamps come from a real check of this timer in this interval.',
  reviewConfirmClock: 'Confirm clock check',
  reviewInvalidClock: 'Enter a valid sequence and two valid UTC timestamps ending in Z or +00:00.',
  reviewEvidenceUpdated: 'The evidence has changed. The queue is up to date.',
  reviewLoadMore: 'Show more causes',
  reviewShowing: 'Showing {shown} of {total} causes',
} as const;

export const reviewUk: Record<keyof typeof reviewEn, string> = {
  scenario_unresolved: 'Невирішені випадки',
  scenario_unresolved_description:
    'Деякі звірки часу й заміни кілець так і не надходять. Досліджуйте чергу перевірки без вигадування відсутніх фактів.',
  reviewNav: 'Потребує уваги',
  reviewEyebrow: 'ВІД ДОКАЗІВ ДО РЕЗУЛЬТАТІВ',
  reviewTitle: 'Потребує уваги',
  reviewDescription:
    'Яких даних бракує, на чиї результати це впливає та що можна безпечно виправити.',
  reviewOpen: 'Відкрити чергу перевірки',
  reviewRefresh: 'Оновити чергу',
  reviewBlockingTimers: 'Таймери, що блокують поточні результати',
  reviewBlockingTimersDescription:
    'Відкрийте чергу перевірки, щоб знайти конкретні проміжки та учасників з невизначеністю.',
  reviewNoBlockingTimers:
    'Жоден відомий приліт не заблоковано відсутніми або суперечливими звірками часу.',
  reviewTimerDiagnosticNote:
    'Історичні проміжки без учасників з невизначеністю залишаються тут; до активної черги потрапляють лише актуальні причини.',
  reviewRace: 'Перевірити ці перегони',
  reviewTimer: 'Перевірити цей таймер',
  reviewActive: 'Впливає на результати',
  reviewHistory: 'Інші спостереження',
  reviewActiveDescription:
    'Невирішені питання, що можуть змінити поточні результати. Закриті перегони також можуть потребувати уточнень.',
  reviewHistoryDescription:
    'Ці спостереження наразі не блокують зареєстрованого учасника. Вони залишаються доступними для перевірки.',
  reviewInformationalDescription:
    'Ці записи не впливають на поточні результати. Вони залишаються в історії для перевірки.',
  reviewInformationalNext:
    'Перегляньте початкові події та діагностику таймера, якщо потрібно простежити цей запис.',
  reviewInspectContext: 'Перевірити контекст',
  reviewAffectedEntries: 'Учасники з невизначеністю',
  reviewAffectedEntriesHint: 'Унікальні заявки з невизначеним часом або ідентичністю.',
  reviewUnknownRings: 'Невідомі кільця',
  reviewUnknownRingsHint: 'Різні виявлені кільця без відповідної заявки на перегони.',
  reviewObservations: 'Спостереження',
  reviewObservationsHint:
    'Події прильоту за цими питаннями; повторні відвідування рахуються окремо.',
  reviewCauses: 'Причини',
  reviewCause: 'Причина',
  reviewAllQueue: 'Підсумки всієї активної черги перевірки',
  reviewIssueCount: 'Причин: {count}',
  reviewCounters:
    'Учасників з невизначеністю: {entries} · невідомих кілець: {rings} · спостережень: {observations}',
  reviewFilters: 'Фільтри перевірки',
  reviewSearch: 'Пошук перегонів, кільця або таймера',
  reviewAllRaces: 'Усі перегони',
  reviewAllCauses: 'Усі причини',
  reviewOnlyTimer: 'Показано таймер {timer}',
  reviewOnlyIssue: 'Показано вибрану причину',
  reviewClear: 'Скинути фільтри перевірки',
  reviewNoActive: 'Результати не потребують уточнень.',
  reviewNoActiveText:
    'Наявних даних достатньо для оцінки відомих прильотів. Голуби без записаного прильоту залишаються у списках учасників.',
  reviewNoHistory: 'Додаткових спостережень немає.',
  reviewNoHistoryText:
    'Тут з’являться спостереження таймерів і прильотів, що потребують пояснення.',
  reviewNoMatches: 'За цими фільтрами причин немає.',
  reviewNoMatchesText: 'Скиньте фільтри, щоб побачити решту черги перевірки.',
  reviewResolved: 'Цього випадку немає в поточній черзі.',
  reviewResolvedText:
    'Випадок або вибрані фільтри могли змінитися. Скиньте фільтри, щоб перевірити поточну чергу.',
  reviewEvidence: 'Докази та учасники',
  reviewNextAction: 'Наступний крок',
  reviewRaceLinks: 'Пов’язані перегони',
  reviewEntriesList: 'Зареєстровані учасники з невизначеністю',
  reviewObservationList: 'Спостереження прильотів',
  reviewClockEvidence: 'Звірки в цьому проміжку',
  reviewMissingClock: 'Бракує звірки годинника',
  reviewMissingClockDescription:
    'Таймер перезапустився, а для цього проміжку ще немає надійної звірки часу.',
  reviewMissingClockNext:
    'Отримайте справжній показ пристрою, еталонний час і номер події звірки в цьому самому проміжку.',
  reviewConflictingClock: 'Звірки часу суперечать одна одній',
  reviewConflictingClockDescription:
    'Звірки одного проміжку дають різні поправки, тому час прильоту залишається невизначеним.',
  reviewConflictingClockNext:
    'Зіставте початкові звірки та журнал перезапусків. Якщо між звірками був справжній перезапуск, запис якого не надійшов, додайте цю початкову подію. Інакше час залишається невизначеним.',
  reviewUnknownRing: 'Кільце не зареєстроване',
  reviewUnknownRingDescription:
    'Записано приліт із кільцем, яке не відповідає жодному учаснику цих перегонів.',
  reviewUnknownRingNext:
    'Зіставте заявку та записи кілець. Записуйте заміну лише за підтвердження, що обидва кільця належать одному голубу.',
  reviewAmbiguousIdentity: 'Кілька відповідних заявок',
  reviewAmbiguousIdentityDescription:
    'Відомі зв’язки кілець ведуть до кількох заявок, тому неможливо однозначно зарахувати приліт.',
  reviewAmbiguousIdentityNext:
    'Зіставте реєстрацію та історію кілець. Новий зв’язок не дозволяє безпечно вибрати між наявними заявками.',
  reviewDuplicateRegistration: 'Один голуб має кілька заявок',
  reviewDuplicateRegistrationDescription:
    'Пов’язані кільця зареєстровано як різних учасників тих самих перегонів.',
  reviewDuplicateRegistrationNext:
    'Перевірте початковий список учасників та історію кілець. Застосунок не може вибрати, яку заявку залишити.',
  reviewDuplicateEntry:
    'Кільця {first} і {second} уже пов’язані з одним голубом. Залиште одну заявку для цього голуба.',
  reviewAmbiguousEntry:
    'Записані зв’язки кільця {ring} не визначають одного голуба. Перевірте початкові записи перед реєстрацією.',
  reviewRegistrationConflict:
    'Список учасників суперечить відомим зв’язкам кілець. Перевірте пов’язані кільця перед реєстрацією цих перегонів.',
  reviewInvalidDuration: 'Час прильоту потребує перевірки',
  reviewInvalidDurationDescription:
    'Записаний приліт не дає додатної тривалості польоту після випуску.',
  reviewInvalidDurationNext:
    'Зіставте час випуску й початкові записи таймера. Приховування події або вигаданий час не зроблять її коректною.',
  reviewAwaitingRace: 'Бракує реєстрації перегонів',
  reviewAwaitingRaceDescription: 'Приліт посилається на перегони, реєстрацію яких ще не отримано.',
  reviewAwaitingRaceNext:
    'Отримайте початкову реєстрацію перегонів. Після її надходження записаний приліт буде оцінено.',
  reviewInspectTimer: 'Перевірити цей проміжок',
  reviewInspectArrival: 'Перевірити приліт',
  reviewInspectJournal: 'Відкрити початкові події',
  reviewRingEvents: 'Початкові прильоти для {ring}',
  reviewExactRing: 'Виявлене кільце (точний збіг)',
  reviewRecordClock: 'Записати звірку часу',
  reviewRecordRestart: 'Записати пропущений перезапуск',
  reviewRestartTitle: 'Записати фактичний перезапуск',
  reviewRestartDescription:
    'Додайте справжній перезапуск із початкового журналу таймера. Його місце в послідовності може пояснити, чому звірки належать різним проміжкам.',
  reviewRestartSequence: 'Номер події перезапуску',
  reviewRestartSequenceHint: 'Вкажіть початковий вільний номер між пов’язаними подіями.',
  reviewRestartClock: 'Показ таймера під час перезапуску, UTC',
  reviewRestartEvidenceNote:
    'Перезапуск — це записаний факт. Не підбирайте нову межу лише для узгодження двох звірок.',
  reviewRestartConfirmation:
    'Цей перезапуск, номер події та показ часу взято з початкового запису пристрою.',
  reviewConfirmRestart: 'Підтвердити запис перезапуску',
  reviewRestartSaved:
    'Перезапуск записано. Проміжки годинника та пов’язані результати перераховано.',
  reviewInvalidRestart:
    'Вкажіть коректний номер події та коректний показ таймера UTC із закінченням Z або +00:00.',
  reviewLinkRing: 'Перевірити відому заміну',
  reviewNoAutomaticFix:
    'Відсутній факт потребує підтвердження. Безпечної автоматичної дії для цієї причини немає.',
  reviewPendingNotIssue:
    'Відсутність запису прильоту сама по собі не є помилкою даних. Таких голубів видно у списку учасників перегонів.',
  reviewCurrentStandings: 'Поточні результати',
  reviewCurrentResultsNote:
    'Розраховано за вже отриманими подіями. Закриття перегонів не фіксує й не публікує ці результати.',
  reviewClosedUnresolved:
    'Перегони закрито, але учасників, яким досі бракує надійного часу або ідентифікації: {count}.',
  reviewCloseCounts:
    'Розрахованих результатів: {arrived} · невизначених заявок: {unresolved} · без запису прильоту: {pending}',
  reviewAuditFocus: 'Показано приліт №{seq} з таймера {timer}.',
  reviewShowAllArrivals: 'Показати всі прильоти',
  reviewTimerFocus: 'Показано вибраний таймер і проміжок роботи годинника.',
  reviewShowAllTimers: 'Показати всі таймери',
  reviewSegmentSelected: 'Вибраний проміжок',
  reviewPreview: 'Переглянути вплив',
  reviewPreviewing: 'Перевіряємо вплив…',
  reviewPreviewTitle: 'Перевірте вплив перед збереженням',
  reviewPreviewBefore: 'До',
  reviewPreviewAfter: 'Після',
  reviewPreviewResults: 'Розраховані результати',
  reviewPreviewUnresolved: 'Невизначені заявки',
  reviewPreviewUnknown: 'Невідомі кільця',
  reviewPreviewRaceChanges: 'Перегони, на які впливає подія',
  reviewPreviewNoChange: 'Ця подія не змінює поточні результати.',
  reviewPreviewDuplicate: 'Цю подію вже записано. Повторне збереження не створить нової події.',
  reviewResolvedIssues: 'Вирішені причини',
  reviewNewIssues: 'Нові причини',
  reviewImprovedEntries: 'Уточнені заявки',
  reviewChangedResults: 'Змінені результати',
  reviewPreviewCounts:
    'Вирішених причин: {resolved} · нових причин: {created} · уточнених заявок: {improved} · змінених результатів: {changed}',
  reviewObservationSample:
    'Показано спостережень: {shown} із {total}. Усі початкові події є в журналі.',
  reviewProblemEventConflict: 'Для цього ідентифікатора події вже збережено інші дані.',
  reviewProblemAmbiguousIdentity: 'Цей зв’язок зробить ідентичність голуба неоднозначною.',
  reviewProblemDuplicateRegistration: 'Цей зв’язок об’єднає різних учасників одних перегонів.',
  reviewProblemUnknownTimer: 'Від цього таймера ще не отримано жодної події.',
  reviewProblemConflictingClock: 'Ця звірка суперечитиме вже записаній поправці в цьому проміжку.',
  reviewProblemInvalidClockOrder: 'Покази таймера не узгоджуються з цим номером у послідовності.',
  reviewPreviewBlocked: 'Цю дію неможливо безпечно застосувати.',
  reviewPreviewStale: 'Дані змінилися. Перегляньте вплив повторно перед збереженням.',
  reviewPreviewRefresh: 'Оновити попередній перегляд',
  reviewEvidenceConfirmation: 'Я звірив(-ла) ці дані з початковими записами.',
  reviewReplacementConfirmation:
    'Я маю підтвердження, що обидва кільця належать одному голубу й заміна відбулася поза перегонами.',
  reviewConfirmReplacement: 'Підтвердити заміну',
  reviewReplacementRisk:
    'Зв’язки кілець впливають на всі перегони, і їх неможливо видалити через цей інтерфейс. Перевірте всі пов’язані перегони перед підтвердженням.',
  reviewClockTitle: 'Записати фактичну звірку годинника',
  reviewClockDescription:
    'Використайте реальну звірку з цього проміжку. Еталонний час має відповідати тому самому моменту, що й показ таймера.',
  reviewClockSequence: 'Номер події звірки',
  reviewClockSequenceHint:
    'Вкажіть номер, присвоєний таймером. Він має бути вільним і належати цьому проміжку.',
  reviewClockReading: 'Фактичний показ таймера, UTC',
  reviewClockReference: 'Фактичний еталонний час, UTC',
  reviewClockUtcHint:
    'Введіть точну часову позначку UTC із закінченням Z або +00:00 та не більш як дев’ятьма знаками дробової частини.',
  reviewClockSaved: 'Звірку часу збережено. Пов’язані результати перераховано.',
  reviewClockConfirmation:
    'Обидві часові позначки взято з реальної звірки цього таймера в цьому проміжку.',
  reviewConfirmClock: 'Підтвердити звірку часу',
  reviewInvalidClock:
    'Вкажіть коректний номер події та дві коректні часові позначки UTC із закінченням Z або +00:00.',
  reviewEvidenceUpdated: 'Докази змінилися. Чергу оновлено.',
  reviewLoadMore: 'Показати більше причин',
  reviewShowing: 'Показано причин: {shown} із {total}',
};
