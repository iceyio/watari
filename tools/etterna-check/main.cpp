// Prints what Etterna's own code reads from .sm and .ssc files, one line of JSON per chart.
//
// The tags, timing and notes go through Etterna's MsdFile, loaders, TimingData and NoteDataUtil.
// Only the loop over the tags is written here: the original one fills a Song, which needs the
// whole game. It follows SSCLoader::LoadFromSimfile and SMLoader::LoadFromSimfile.
#include "Etterna/Globals/global.h"

#include <cstdio>
#include <fstream>
#include <map>
#include <sstream>

#include "Etterna/FileTypes/MsdFile.h"
#include "Etterna/Models/Misc/LocalizedString.h"
#include "Etterna/Models/Lua/LuaBinding.h"
#include "Etterna/Models/Misc/TimingData.h"
#include "Etterna/Singletons/LuaManager.h"
#include "Etterna/Models/NoteData/NoteData.h"
#include "Etterna/Models/NoteData/NoteDataUtil.h"
#include "Etterna/Models/NoteLoaders/NotesLoaderSM.h"
#include "Etterna/Models/NoteLoaders/NotesLoaderSSC.h"
#include "RageUtil/Utils/RageUtil.h"

// Etterna's classes register themselves with its Lua engine at start. There is none here.
LuaBinding::LuaBinding() = default;
LuaBinding::~LuaBinding() = default;
void
LuaBinding::Register(lua_State* /*unused*/)
{
}
LuaReference::LuaReference() = default;
LuaReference::LuaReference(const LuaReference& /*unused*/) {}
LuaReference::~LuaReference() = default;
auto
LuaReference::operator=(const LuaReference& /*unused*/) -> LuaReference&
{
	return *this;
}
void
LuaManager::Register(RegisterWithLuaFn /*unused*/)
{
}
// Its translated texts load from the theme.
LocalizedString::LocalizedString(const std::string& /*unused*/, const std::string& /*unused*/)
  : m_pImpl(nullptr)
{
}
LocalizedString::~LocalizedString() = default;

static std::string
json(const std::string& text)
{
	std::string out = "\"";
	for (const char c : text) {
		if (c == '"' || c == '\\')
			out += '\\';
		if (static_cast<unsigned char>(c) < 32)
			out += ' ';
		else
			out += c;
	}
	return out + "\"";
}

static void
timing_tag(TimingData& timing, const std::string& name, const std::string& value, bool ssc)
{
	SSCLoader loader;
	SMLoader old;
	if (name == "OFFSET")
		timing.m_fBeat0OffsetInSeconds = StringToFloat(value);
	else if (name == "BPMS" && ssc)
		loader.ProcessBPMs(timing, value, "");
	else if (name == "STOPS" && ssc)
		loader.ProcessStops(timing, value, "");
	else if (name == "WARPS")
		loader.ProcessWarps(timing, value, 0.83f, "");
	else if (name == "SCROLLS")
		loader.ProcessScrolls(timing, value, "");
	else if (name == "DELAYS")
		old.ProcessDelays(timing, value);
	else if (name == "FAKES")
		old.ProcessFakes(timing, value);
}

static void
print(const std::map<std::string, std::string>& tags, TimingData timing, const std::string& type,
	  const std::string& data)
{
	static const std::map<std::string, int> columns = {
		{ "dance-single", 4 }, { "pump-single", 5 }, { "dance-solo", 6 },
		{ "kb7-single", 7 },   { "dance-double", 8 },
	};
	timing.TidyUpData(false);
	NoteData notes;
	notes.SetNumTracks(columns.at(type));
	NoteDataUtil::LoadFromSMNoteDataString(notes, data);
	printf("{\"stepstype\":%s,\"tags\":{", json(type).c_str());
	const char* comma = "";
	for (const auto& [name, value] : tags) {
		printf("%s%s:%s", comma, json(name).c_str(), json(value).c_str());
		comma = ",";
	}
	printf("},\"notes\":[");
	comma = "";
	const auto ms = [&](int row) {
		return timing.GetTimeFromRowFastNoOffset(row) * 1000.0;
	};
	FOREACH_NONEMPTY_ROW_ALL_TRACKS(notes, row)
	{
		for (int column = 0; column < notes.GetNumTracks(); column++) {
			const auto& note = notes.GetTapNote(column, row);
			if (note.type == TapNoteType_Empty || !timing.IsJudgableAtRow(row))
				continue;
			const char* kind = note.type == TapNoteType_Mine ? "m"
							   : note.type != TapNoteType_HoldHead
								 ? "n"
								 : (note.subType == TapNoteSubType_Roll ? "r" : "h");
			printf("%s[%.3f,%.3f,%d,\"%s\"]", comma, ms(row), ms(row + note.iDuration), column,
				   kind);
			comma = ",";
		}
	}
	printf("],\"scrolls\":[");
	comma = "";
	for (const auto* segment : timing.GetTimingSegments(SEGMENT_SCROLL)) {
		printf("%s[%.3f,%.6f]", comma, ms(segment->GetRow()), ToScroll(segment)->GetRatio());
		comma = ",";
	}
	printf("],\"bpms\":[");
	comma = "";
	for (const auto* segment : timing.GetTimingSegments(SEGMENT_BPM)) {
		printf("%s[%.3f,%.6f]", comma, ms(segment->GetRow()), ToBPM(segment)->GetBPM());
		comma = ",";
	}
	printf("]}\n");
}

int
main(int argc, char** argv)
{
	for (int i = 1; i < argc; i++) {
		const std::string path = argv[i];
		const bool ssc = path.size() > 4 && path.substr(path.size() - 4) == ".ssc";
		std::ifstream file(path, std::ios::binary);
		std::stringstream text;
		text << file.rdbuf();
		MsdFile msd;
		msd.ReadFromString(text.str(), true);
		std::map<std::string, std::string> song;
		std::map<std::string, std::string> chart;
		TimingData song_timing;
		TimingData chart_timing;
		bool in_chart = false;
		bool own_timing = false;
		std::vector<std::vector<std::string>> old_charts;
		for (unsigned tag = 0; tag < msd.GetNumValues(); tag++) {
			const auto& params = msd.GetValue(tag);
			const std::string name = make_upper(params[0]);
			if (name == "NOTEDATA") {
				in_chart = true;
				own_timing = false;
				chart = song;
				chart_timing = TimingData(song_timing.m_fBeat0OffsetInSeconds);
			} else if (name == "NOTES" && !ssc) {
				old_charts.push_back(params.params);
			} else if (name == "NOTES" && in_chart) {
				in_chart = false;
				print(chart, own_timing ? chart_timing : song_timing, chart["STEPSTYPE"],
					  params[1]);
			} else {
				(in_chart ? chart : song)[name] = params[1];
				const bool timing_name = name == "OFFSET" || name == "BPMS" || name == "STOPS" ||
										 name == "WARPS" || name == "SCROLLS" ||
										 name == "DELAYS" || name == "FAKES";
				if (timing_name) {
					own_timing |= in_chart;
					timing_tag(in_chart ? chart_timing : song_timing, name, params[1], ssc);
				}
			}
		}
		if (ssc)
			continue;
		SMLoader loader;
		std::vector<std::pair<float, float>> bpms;
		std::vector<std::pair<float, float>> stops;
		loader.ParseBPMs(bpms, song["BPMS"]);
		loader.ParseStops(stops, song["STOPS"]);
		loader.ProcessBPMsAndStops(song_timing, bpms, stops);
		for (auto& params : old_charts) {
			std::string type = params.at(1);
			std::string name = params.at(2);
			Trim(type);
			Trim(name);
			chart = song;
			chart["DESCRIPTION"] = name;
			print(chart, song_timing, type, params.at(6));
		}
	}
	return 0;
}
