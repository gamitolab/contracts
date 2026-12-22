package com.gamitolab.contracts

/** Only code written by `contracts generate` calls this. It can change in any release. */
@RequiresOptIn(message = "Only generated contract code may use this.", level = RequiresOptIn.Level.ERROR)
@Retention(AnnotationRetention.BINARY)
@Target(AnnotationTarget.CLASS, AnnotationTarget.CONSTRUCTOR)
annotation class InternalContractsApi
