cask "corbase" do
  version "2.1.0"
  sha256 "3baff607eb432abd72950ce2411a3a26467ad4d2c705f655cc2456d108179fa6"

  url "https://github.com/apogex/corbase/releases/download/v#{version}/Corbase_#{version}.dmg"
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
end
