cask "corbase" do
  version "1.0.0"
  sha256 "0000000000000000000000000000000000000000000000000000000000000000"

  url "https://github.com/apogex/corbase/releases/download/v#{version}/Corbase_#{version}_aarch64.dmg"
  name "Corbase"
  desc "Local-first Apple Health & endurance training analytics powered by DuckDB and FastAPI"
  homepage "https://github.com/apogex/corbase"

  depends_on macos: ">= :monterey"
  depends_on arch: :arm64

  app "Corbase.app"

  zap trash: [
    "~/Library/Application Support/Corbase",
    "~/Library/Caches/com.apogex.corbase",
    "~/Library/Preferences/com.apogex.corbase.plist",
    "~/Library/Saved Application State/com.apogex.corbase.savedState",
  ]
end
