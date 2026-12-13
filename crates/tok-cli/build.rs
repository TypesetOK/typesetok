fn main() {
    #[cfg(windows)]
    {
        println!("cargo:rerun-if-changed=../../assets/icon.ico");
        let mut res = tauri_winres::WindowsResource::new();
        res.set_icon("../../assets/icon.ico");
        res.set("ProductName", "TypesetOK");
        res.set("FileDescription", "TypesetOK CLI Typesetting Engine");
        res.set("OriginalFilename", "tok-cli.exe");
        res.set("CompanyName", "TypesetOK");
        res.set_manifest(
            r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
      </requestedPrivileges>
    </security>
  </trustInfo>
</assembly>"#,
        );
        if let Err(err) = res.compile() {
            println!("cargo:warning=Failed to embed Windows resources in tok-cli: {err}");
        }
    }
}
