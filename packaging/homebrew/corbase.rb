cask "corbase" do
  version "1.1.1"
  sha256 "aef07459ec2957a3382cdd4896e67ffab6d712ca51c488657c25307d1cc23e3d"

  url "https://github.com/apogex/corbase/releases/download/v#{version}/Corbase_#{version}_aarch64.dmg"
  name "Corbase"
  desc "Local-first Apple Health recovery, sleep, and endurance analytics"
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
