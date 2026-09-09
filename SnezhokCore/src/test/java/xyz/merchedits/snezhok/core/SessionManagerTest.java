package xyz.merchedits.snezhok.core;

import android.content.SharedPreferences;
import java.lang.reflect.Proxy;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

/** Standalone JVM behavior checks; Android encryption still requires a device. */
public final class SessionManagerTest {
    private static final AuthSession EXPIRED = session("old", 0);
    private static AuthSession session(String token, long expiry) {
        return new AuthSession(token, "refresh-" + token, expiry, "user", "tester", "Tester");
    }
    private static class Store implements SessionStore {
        AuthSession saved = EXPIRED;
        boolean failWrite, failClear;
        int writes;
        public AuthSession read() { return saved; }
        public void write(AuthSession value) {
            if (failWrite) throw new SessionPersistenceException("test write failure");
            saved = value; writes++;
        }
        public void clear() {
            if (failClear) throw new SessionPersistenceException("test clear failure");
            saved = null;
        }
    }
    private static HttpTransport.Response response() {
        return new HttpTransport.Response(200, "{\"accessToken\":\"new\",\"refreshToken\":\"rotated\",\"expiresIn\":3600,\"user\":{\"id\":\"user\",\"username\":\"tester\"}}");
    }
    private static void await(CountDownLatch latch) {
        try { if (!latch.await(5, TimeUnit.SECONDS)) throw new AssertionError("Latch did not complete"); }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new AssertionError(e); }
    }
    private static <T> T done(Future<T> future) throws Exception { return future.get(5, TimeUnit.SECONDS); }
    private static void fails(Future<?> future, Class<?> kind) throws Exception {
        try { done(future); throw new AssertionError("Expected " + kind.getSimpleName()); }
        catch (ExecutionException e) { if (!kind.isInstance(e.getCause())) throw e; }
        catch (CancellationException e) { if (!kind.isInstance(e)) throw e; }
    }
    public static void main(String[] args) throws Exception {
        CountDownLatch reading = new CountDownLatch(1), releaseRead = new CountDownLatch(1);
        long uiThread = Thread.currentThread().getId();
        Store slow = new Store() {
            public AuthSession read() {
                if (Thread.currentThread().getId() == uiThread) throw new AssertionError("Read on caller thread");
                reading.countDown(); await(releaseRead); return saved;
            }
        };
        SnezhokApiClient api = new SnezhokApiClient("https://fixture.invalid", (method,url,headers,body) -> response());
        try (SessionManager manager = new SessionManager(api, () -> slow)) {
            await(reading);
            if (manager.current() != null || manager.state() != SessionManager.State.LOADING) throw new AssertionError("Loading state");
            releaseRead.countDown(); done(manager.initialization());
            if (manager.current() != EXPIRED) throw new AssertionError("Loaded session missing");
        }

        AtomicInteger refreshes = new AtomicInteger();
        CountDownLatch refreshing = new CountDownLatch(1), releaseRefresh = new CountDownLatch(1);
        SnezhokApiClient slowApi = new SnezhokApiClient("https://fixture.invalid", (method,url,headers,body) -> {
            refreshes.incrementAndGet(); refreshing.countDown(); await(releaseRefresh); return response();
        });
        Store durable = new Store();
        try (SessionManager manager = new SessionManager(slowApi, durable)) {
            done(manager.initialization());
            Future<String> first = manager.validAccessToken(); await(refreshing);
            if (manager.current() != EXPIRED) throw new AssertionError("Network blocked current session read");
            Future<String> second = manager.validAccessToken(); releaseRefresh.countDown();
            if (!done(first).equals("new") || !done(second).equals("new") || refreshes.get()!=1 || durable.writes!=1) throw new AssertionError("Refresh was not single flight and durable");
        }

        CountDownLatch started = new CountDownLatch(1), release = new CountDownLatch(1);
        SnezhokApiClient racing = new SnezhokApiClient("https://fixture.invalid", (method,url,headers,body) -> {
            started.countDown(); await(release); return response();
        });
        Store signedOut = new Store();
        try (SessionManager manager = new SessionManager(racing, signedOut)) {
            done(manager.initialization());
            Future<String> refresh = manager.validAccessToken(); await(started);
            Future<Void> logout = manager.logoutLocal();
            if (manager.current()!=null) throw new AssertionError("Logout did not invalidate snapshot");
            release.countDown(); fails(refresh, CancellationException.class); done(logout);
            if (signedOut.saved!=null || signedOut.writes!=0) throw new AssertionError("Late refresh restored signed-out account");
        }

        Store broken = new Store(); broken.failWrite = true;
        try (SessionManager manager = new SessionManager(api, broken)) {
            done(manager.initialization());
            fails(manager.validAccessToken(), SessionPersistenceException.class);
            if (manager.current()!=null || manager.state()!=SessionManager.State.FAILED) throw new AssertionError("Failed write accepted session");
            broken.failWrite=false;
            done(manager.login("tester", "fixture", "test"));
            if (!manager.current().getAccessToken().equals("new")) throw new AssertionError("Login recovery failed");
            broken.failClear=true;
            fails(manager.logoutLocal(), SessionPersistenceException.class);
            if (manager.state()!=SessionManager.State.FAILED) throw new AssertionError("Failed clear reported success");
            broken.failClear=false; done(manager.logoutLocal());
            if (broken.saved!=null || manager.state()!=SessionManager.State.READY) throw new AssertionError("Clear recovery failed");
        }

        try (SessionManager manager = new SessionManager(api, () -> { throw new SessionPersistenceException("read failed"); })) {
            fails(manager.initialization(), SessionPersistenceException.class);
            if (manager.state()!=SessionManager.State.FAILED || manager.failure()==null) throw new AssertionError("Startup failure hidden");
        }
        for (boolean committed : new boolean[]{false,true}) {
            AtomicInteger commits=new AtomicInteger();
            SharedPreferences.Editor editor=(SharedPreferences.Editor)Proxy.newProxyInstance(SessionManagerTest.class.getClassLoader(), new Class[]{SharedPreferences.Editor.class}, (proxy,method,arguments) -> {
                if (method.getName().equals("commit")) { commits.incrementAndGet(); return committed; }
                return proxy;
            });
            SharedPreferences preferences=(SharedPreferences)Proxy.newProxyInstance(SessionManagerTest.class.getClassLoader(), new Class[]{SharedPreferences.class}, (proxy,method,arguments) -> editor);
            AndroidSessionStore androidStore=new AndroidSessionStore(preferences);
            try { androidStore.clear(); if (!committed) throw new AssertionError("Android clear ignored commit failure"); }
            catch (SessionPersistenceException error) { if (committed) throw error; }
            if (commits.get()!=1) throw new AssertionError("Clear did not commit once");
        }
        System.out.println("PASS: asynchronous loading, nonblocking reads, refresh single flight, logout race, persistence failure/recovery, startup failure, Android clear acknowledgement");
    }
}
