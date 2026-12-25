// Prints what Quaver's own code reads from .qua, .osu and .mc files, one line of JSON per file.
using System.Text.Json;
using Quaver.API.Maps;
using Quaver.API.Maps.Parsers;
using Quaver.API.Maps.Parsers.Malody;

foreach (var path in args)
{
    var osu = path.EndsWith(".osu");
    var beatmap = osu ? new OsuBeatmap(path) : null;
    var qua = osu ? beatmap!.ToQua()
        : path.EndsWith(".mc") ? MalodyFile.Parse(path).ToQua()
        : Qua.Parse(path, false);
    Console.WriteLine(JsonSerializer.Serialize(new
    {
        errors = qua.Validate(),
        valid = !osu || beatmap!.IsValid,
        keys = qua.GetKeyCount(),
        title = qua.Title,
        titleUnicode = beatmap?.TitleUnicode,
        artist = qua.Artist,
        artistUnicode = beatmap?.ArtistUnicode,
        creator = qua.Creator,
        name = qua.DifficultyName,
        audio = qua.AudioFile,
        background = qua.BackgroundFile,
        banner = qua.BannerFile,
        preview = qua.SongPreviewTime,
        samples = qua.CustomAudioSamples.Select(s => s.Path),
        notes = qua.HitObjects.Select(h => new object[]
        {
            h.StartTime, h.IsLongNote ? h.EndTime : h.StartTime, h.Lane - 1,
            h.Type.ToString() == "Mine" ? "m" : h.IsLongNote ? "h" : "n", (int)h.HitSound, h.KeySounds.Count,
        }),
        bpms = qua.TimingPoints.Select(t => new[] { t.StartTime, t.Bpm }),
        svs = qua.SliderVelocities.Select(s => new[] { s.StartTime, s.Multiplier }),
        normalised = qua.BPMDoesNotAffectScrollVelocity,
    }));
}
