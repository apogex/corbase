cask "corbase" do
  version "1.0.5"
  sha256 "f392e7a182aca8fd4d40626459dff022dd8228623921204ed281f73b754bf95c"

  url "https://github.com/apogex/corbase/releases/download/v#{version}/Corbase_#{version}_aarch64.dmg",
      verified: "github.com/apogex/corbase/"
  name "Corbase"
  desc "Local-first Apple Health and endurance training analytics desktop app"
  homepage "https://corbase.app/"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: :monterey
  depends_on arch: :arm64

  app "Corbase.app"

  zap trash: [
    "~/Library/Application Support/Corbase",
    "~/Library/Caches/com.apogex.corbase",
    "~/Library/Preferences/com.apogex.corbase.plist",
    "~/Library/Saved Application State/com.apogex.corbase.savedState",
    "~/Library/WebKit/com.apogex.corbase",
  ]

  caveats <<~EOS
    Corbase is currently unsigned (no paid Apple Developer certificate).
    If macOS blocks the first launch, clear the quarantine flag with:
      xattr -cr "/Applications/Corbase.app"
  EOS
end
