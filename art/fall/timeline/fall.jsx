// luno, falling: for After Effects, File > Scripts > Run Script File. Written by timelines.py.
(function () {
  var here = File($.fileName).parent, FPS = 30;
  function load(name) { return app.project.importFile(new ImportOptions(File(here.fsName + "/" + name))); }
  app.beginUndoGroup("luno, falling");
  var comp = app.project.items.addComp("luno, falling", 1080, 1920, 1, 345 / FPS, FPS);
  function shot(name, from, to) {
    var layer = comp.layers.add(load("clips/" + name + ".mp4"));
    layer.name = name; layer.startTime = from / FPS; layer.inPoint = from / FPS; layer.outPoint = to / FPS;
  }
  comp.layers.add(load("sounds.wav"));
  shot("roof", 0, 55);
  shot("jet", 55, 102);
  shot("close", 102, 134);
  shot("down", 134, 164);
  shot("land", 164, 250);
  shot("home", 250, 345);
  comp.markerProperty.setValueAtTime(195 / FPS, new MarkerValue("landing, on the drop"));
  comp.markerProperty.setValueAtTime(219 / FPS, new MarkerValue("beat 1"));
  comp.markerProperty.setValueAtTime(234 / FPS, new MarkerValue("beat 2"));
  comp.markerProperty.setValueAtTime(250 / FPS, new MarkerValue("beat 3"));
  comp.markerProperty.setValueAtTime(281 / FPS, new MarkerValue("beat 4"));
  comp.markerProperty.setValueAtTime(297 / FPS, new MarkerValue("beat 5"));
  comp.markerProperty.setValueAtTime(313 / FPS, new MarkerValue("beat 6"));
  // The song is not here, its owners decide who may use it. STRUCT (Slowed) by UdieNnx, from 76.97 s on, puts the drop on the landing.
  var song = File.openDialog("STRUCT (Slowed) by UdieNnx, your own copy. Cancel for none.");
  if (song) { var music = comp.layers.add(app.project.importFile(new ImportOptions(song))); music.startTime = -76.970; music.inPoint = 0; music.outPoint = 345 / FPS; }
  comp.openInViewer();
  app.endUndoGroup();
})();
