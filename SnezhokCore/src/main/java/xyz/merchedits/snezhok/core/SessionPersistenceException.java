package xyz.merchedits.snezhok.core;

/** Storage did not acknowledge a session write or removal. Authentication must recover. */
public final class SessionPersistenceException extends IllegalStateException {
    public SessionPersistenceException(String message) { super(message); }
    public SessionPersistenceException(String message, Throwable cause) { super(message, cause); }
}
