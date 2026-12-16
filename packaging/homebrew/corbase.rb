cask "corbase" do
  version "1.0.0"
  sha256 "9699e175097886836f65c62dc3407f41f41720bc08273b532f52982fd3f26fce"

  url "https://github.com/apogex/corbase/releases/download/v#{version}/Corbase_#{version}_aarch64.dmg"
  name "Corbase"
  desc "Local-first Apple Health and endurance training analytics desktop app"
  homepage "https://github.com/apogex/corbase"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: ">= :monterey"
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
