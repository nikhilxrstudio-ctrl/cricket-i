import { Transform } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

const toOptionalInt = ({ value }: { value: unknown }) =>
  value === undefined || value === null || value === '' ? undefined : Number(value);

export class QueryBowlingDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  format?: string;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  competitionId?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  seasonId?: number;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  teamId?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  opponentId?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  venueId?: number;

  @IsOptional()
  @IsIn(['powerplay', 'middle', 'death', 'early', 'late'])
  phase?: string;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(0)
  minBalls?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(0)
  minInnings?: number;

  @IsOptional()
  @IsIn(['wickets', 'economy', 'average', 'strikeRate', 'maidens', 'overs', 'dotBallPct', 'runsConceded', 'innings'])
  sortBy?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class QueryBowlingCompareDto {
  @IsString()
  playerIds!: string;

  @IsOptional()
  @IsString()
  format?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;
}
