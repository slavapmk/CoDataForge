# Worker ownership acceptance

Use a new, empty, disposable PostgreSQL database and a local directory for synthetic files. The test creates tables and a trigger in that database and leaves the database contents in place. Do not point it at an existing environment. The database user must be allowed to create tables and triggers and terminate its own sessions. Install the backend requirements in a Python environment, then from `backend/` run:

```powershell
$env:CDF_TEST_POSTGRES_URL = 'postgresql+psycopg://TEST_USER:TEST_PASSWORD@127.0.0.1:5432/EMPTY_TEST_DATABASE'
python -m unittest discover -s tests -p test_worker_ownership_postgres.py -v
```

The test starts the actual worker in separate processes. The second process wraps the SQLAlchemy scalar call only to record when the ownership lock attempt returns false; it otherwise runs `run_forever` unchanged. Captured worker stdout and stderr are printed if the test fails, and unexpected worker exits fail the wait immediately. It blocks the second synthetic import row using a PostgreSQL trigger and a separate advisory lock, waits for the first receipt to commit, starts a second worker, waits for its failed ownership attempt, and checks the first job remains running with one receipt. It kills the first process, unblocks the row, and verifies recovery produces exactly two conversations and receipts. It repeats job creation through the application handler using the same idempotency key and checks the original receipt. A second import terminates the active worker's PostgreSQL backend while its second row is blocked, checks that worker exits rather than reconnecting, and verifies recovery produces exactly four conversations and receipts in total. Finally it exports the two-row synthetic snapshot and checks the committed artifact contents. All waits have a 30-second deadline.

This scenario does not test graceful signal handling, HTTP transport, PostgreSQL transaction pooling, a real multi-host filesystem, or an interrupted export. Those require separate acceptance. In particular, transaction-pooling proxies are unsupported because the consumer lock belongs to a PostgreSQL session. Stop all old workers before upgrading to this version; an old worker does not take the lock. A worker can be started again after shutdown, and it recovers jobs only after acquiring the lock.
