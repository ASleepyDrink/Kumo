Copies of files from Suwayomi-Server v2.4.2373's AndroidCompat (MPL-2.0; `Build.java` Apache-2.0),
changed so Aniyomi extensions work: preference setters that threw `Stub!` are implemented, and
`Build` describes a device instead of holding nulls. Kumo's jar comes first on the classpath, so these win.
