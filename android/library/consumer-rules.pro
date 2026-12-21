# The contract runtime finds its Android binding by name at the first entry (ContractRuntime.BINDER) and calls these.
-keep class com.gamitolab.contracts.BaseBinding { public static boolean isMainThread(); public static void post(java.lang.Runnable); public static void bind(); }
# The engine calls these through JNI by class and member name.
-keep class com.margelo.nitro.contracts.** { *; }
