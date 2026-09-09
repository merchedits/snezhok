package xyz.merchedits.snezhok.core;

import org.json.JSONObject;
import java.util.concurrent.Callable;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** Owns session I/O on one worker. UI reads never wait for storage or the network. */
public final class SessionManager implements AutoCloseable {
    public enum State { LOADING, READY, FAILED, CLOSED }
    private static final long EARLY_REFRESH_MS = 30_000L;
    private final SnezhokApiClient api;
    private final Callable<SessionStore> storeFactory;
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> new Thread(r, "snezhok-session"));
    private final Object generationLock = new Object();
    private long generation;
    private SessionStore store;
    private volatile AuthSession session;
    private volatile State state = State.LOADING;
    private volatile Exception failure;
    private final Future<AuthSession> initialization;

    public SessionManager(SnezhokApiClient api, SessionStore store) {
        this(api, () -> store);
    }

    public SessionManager(SnezhokApiClient api, Callable<SessionStore> storeFactory) {
        this.api = api;
        this.storeFactory = storeFactory;
        initialization = worker.submit(() -> {
            try {
                store = this.storeFactory.call();
                AuthSession loaded = store.read();
                synchronized (generationLock) {
                    checkGeneration(0);
                    session = loaded;
                    state = State.READY;
                }
                return loaded;
            } catch (Exception error) {
                recordFailure(0, error);
                throw error;
            }
        });
    }

    /** Null while loading, signed out, or failed; inspect state() to distinguish them. */
    public AuthSession current() { return session; }
    public State state() { return state; }
    public Exception failure() { return failure; }
    /** Observe completion off the UI thread. All operation failures reach their Future. */
    public Future<AuthSession> initialization() { return initialization; }

    public Future<AuthSession> login(String username, String password, String deviceName) {
        long expected = beginAccountChange();
        return submit(expected, () -> {
            clearPreviousAccount(expected);
            return replace(expected, api.login(username, password, deviceName));
        });
    }

    public Future<AuthSession> register(String email, String username, String password, String deviceName) {
        long expected = beginAccountChange();
        return submit(expected, () -> {
            clearPreviousAccount(expected);
            return replace(expected, api.register(email, username, password, deviceName));
        });
    }

    public Future<String> validAccessToken() {
        long expected = currentGeneration();
        return submit(expected, () -> accessToken(expected));
    }

    public Future<JSONObject> bootstrap() {
        long expected = currentGeneration();
        return submit(expected, () -> api.bootstrap(accessToken(expected)));
    }

    public Future<Void> logoutLocal() {
        long expected = beginAccountChange();
        return submit(expected, () -> {
            synchronized (generationLock) {
                checkGeneration(expected);
                requireStore().clear();
                failure = null;
                state = State.READY;
            }
            return null;
        });
    }

    private String accessToken(long expected) throws Exception {
        if (state == State.FAILED) throw new IllegalStateException("Session recovery is required", failure);
        AuthSession active = session;
        if (active == null) throw new ApiException(401, "NOT_AUTHENTICATED", "Sign in to continue", null);
        if (active.needsRefresh(System.currentTimeMillis(), EARLY_REFRESH_MS)) {
            active = replace(expected, api.refresh(active.getRefreshToken()));
        }
        checkGeneration(expected);
        return active.getAccessToken();
    }

    private AuthSession replace(long expected, AuthSession replacement) throws Exception {
        synchronized (generationLock) {
            checkGeneration(expected);
            requireStore().write(replacement);
            session = replacement;
            failure = null;
            state = State.READY;
        }
        return replacement;
    }

    private void clearPreviousAccount(long expected) throws Exception {
        synchronized (generationLock) {
            checkGeneration(expected);
            requireStore().clear();
        }
    }

    private SessionStore requireStore() throws Exception {
        if (store == null) store = storeFactory.call();
        return store;
    }

    private long beginAccountChange() {
        synchronized (generationLock) {
            if (state == State.CLOSED) throw new IllegalStateException("Session manager is closed");
            generation++;
            session = null;
            failure = null;
            state = State.LOADING;
            return generation;
        }
    }

    private long currentGeneration() {
        synchronized (generationLock) { return generation; }
    }

    private void checkGeneration(long expected) {
        synchronized (generationLock) {
            if (generation != expected || state == State.CLOSED) throw new CancellationException("Session changed");
        }
    }

    private <T> Future<T> submit(long expected, Callable<T> operation) {
        return worker.submit(() -> {
            try {
                checkGeneration(expected);
                T result = operation.call();
                checkGeneration(expected);
                return result;
            } catch (Exception error) {
                recordFailure(expected, error);
                throw error;
            }
        });
    }

    private void recordFailure(long expected, Exception error) {
        synchronized (generationLock) {
            if (generation != expected || state == State.CLOSED) return;
            failure = error;
            // A failed durable write must never expose an accepted session.
            if (error instanceof SessionPersistenceException || state == State.LOADING) {
                session = null;
                state = State.FAILED;
            }
        }
    }

    @Override public void close() {
        synchronized (generationLock) {
            generation++;
            session = null;
            state = State.CLOSED;
        }
        for (Runnable queued : worker.shutdownNow()) {
            if (queued instanceof Future<?>) ((Future<?>) queued).cancel(false);
        }
    }
}
