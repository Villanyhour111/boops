Pod::Spec.new do |s|
  s.name = 'T3AppIntents'
  s.version = '1.0.0'
  s.summary = 'Hands Siri and Shortcuts bot messages to the app.'
  s.description = 'Shares the bot list with the App Intents and passes their messages to JS.'
  s.author = 'T3 Tools'
  s.homepage = 'https://t3tools.com'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
